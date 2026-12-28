-- Defesa em profundidade: o RLS segurava sozinho tabelas em que anon e
-- authenticated tinham todos os privilegios (inclusive TRUNCATE, que NAO passa
-- pelo RLS). Um erro numa migration futura exporia tudo.
--
-- Mantido de proposito:
--  * SELECT do anon em todas as tabelas: politicas de outras tabelas fazem
--    subconsulta (ex.: artigos -> Usuarios) e o Postgres confere o privilegio
--    de quem consulta; tirar o SELECT faria o blog/diretorio publico falhar
--    com "permission denied". O RLS segue escondendo as linhas.
--  * INSERT do anon em ContatoDiretorio (formulario publico do diretorio).
--
-- Tabelas sem nenhuma politica sao usadas so pelo service_role: anon e
-- authenticated perdem tudo nelas.

do $$
declare
  r record;
begin
  -- anon: so leitura (RLS filtra), em tabelas e views
  for r in
    select c.relname
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v')
  loop
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from anon', r.relname);
    execute format('revoke truncate, references, trigger on public.%I from authenticated', r.relname);
  end loop;

  -- tabelas com RLS e sem politica: somente service_role
  for r in
    select c.relname
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
      and not exists (select 1 from pg_policy p where p.polrelid = c.oid)
  loop
    execute format('revoke all on public.%I from anon, authenticated', r.relname);
  end loop;
end
$$;

grant insert on public."ContatoDiretorio" to anon;

-- Tabelas futuras nascem sem escrita para anon e sem TRUNCATE/REFERENCES/TRIGGER
-- para authenticated. Quem criar tabela publica de escrita anonima precisa
-- de GRANT explicito na propria migration.
alter default privileges for role postgres in schema public
  revoke insert, update, delete, truncate, references, trigger on tables from anon;
alter default privileges for role postgres in schema public
  revoke truncate, references, trigger on tables from authenticated;
