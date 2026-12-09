-- Usuarios: a propria conta nao pode se dar papel de admin, plano pago ou outros
-- campos reservados ao inserir a sua linha pela API.
--
-- Problema (achado em 2026-12-08, confirmado em transacao desfeita): o grant de
-- INSERT de "authenticated" cobre todas as colunas e a policy usuarios_self so
-- confere id_user = auth.uid(). Qualquer conta logada (qualquer pessoa pode se
-- cadastrar no site) inseria uma linha propria com role = 'admin' -- e is_admin()
-- passava a responder true para ela, abrindo os dados de todos os profissionais
-- (pacientes inclusive). Do mesmo jeito daria para se cadastrar ja com plano pago.
-- Nao havia indice unico em id_user, entao isso valia ate para quem ja tinha linha.
--
-- Correcao:
--   1. id_user unico (hoje nao ha repetidos): uma linha por conta.
--   2. Trigger BEFORE INSERT que recusa valores reservados quando quem insere e a
--      propria sessao (anon/authenticated) e nao e admin. O cadastro do site
--      (web/lib/actions/auth.js: role psicologo, aprovado true, crp_conferido
--      false) continua passando. Chave de servico (onboarding do WhatsApp,
--      cadastro pelo admin, smokes) e funcoes SECURITY DEFINER rodam com outro
--      papel e nao sao afetadas.
--   3. Sem DELETE/TRUNCATE para anon/authenticated: o app nunca apaga Usuarios pela
--      sessao do usuario, e apagar + reinserir contornaria a revogacao de aprovacao.
--
-- A funcao do trigger NAO e SECURITY DEFINER de proposito: precisa enxergar o
-- papel de quem executa (current_user).

create unique index if not exists "Usuarios_id_user_key" on public."Usuarios" (id_user);

create or replace function public.usuarios_protege_cadastro()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated') and not public.is_admin() then
    if new.role is distinct from 'psicologo'
      or coalesce(new.plano, 'gratis') <> 'gratis'
      or new.plano_pago is not null
      or new.plano_pretendido is not null
      or new.plano_pretendido_a_partir_de is not null
      or new.assinatura_status is not null
      or new.assinatura_vencida_em is not null
      or new.asaas_customer_id is not null
      or new.asaas_subscription_id is not null
      or new.teste_plano is not null
      or new.teste_expira_em is not null
      or new.teste_aviso_enviado_em is not null
      or new.plano_teste_expira_em is not null
      or coalesce(new.crp_conferido, false)
      or coalesce(new.criador_conteudo, false)
      or coalesce(new.whatsapp_verified, false)
    then
      raise exception 'Cadastro com campos reservados.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists usuarios_protege_cadastro on public."Usuarios";
create trigger usuarios_protege_cadastro
  before insert on public."Usuarios"
  for each row execute function public.usuarios_protege_cadastro();

revoke delete, truncate on public."Usuarios" from anon, authenticated;
revoke insert on public."Usuarios" from anon;
