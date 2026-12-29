// Ensaio da migration de ciencia da privacidade, num UNICO bloco SQL com rollback.
//   node --env-file=.env.local scripts/ensaio-ciencia-privacidade.mjs         -> migration + asserts, rollback
//   node --env-file=.env.local scripts/ensaio-ciencia-privacidade.mjs red     -> so asserts (sem migration), deve falhar
//   node --env-file=.env.local scripts/ensaio-ciencia-privacidade.mjs aplicar -> so a migration, com commit
import fs from "node:fs";
import pg from "pg";

const migration = fs.readFileSync(new URL("../../supabase/migrations/20261229000001_ciencia_privacidade.sql", import.meta.url), "utf8");

const asserts = `
do $t$
declare
  dono uuid; outro uuid; pid bigint; tok text; n int; falhou boolean;
  vazio jsonb := '{}'::jsonb;
begin
  select id into dono from auth.users order by created_at limit 1;
  select id into outro from auth.users where id <> dono order by created_at limit 1;
  insert into "Paciente" (nome, owner) values ('Paciente Ensaio Ficticio', dono) returning id into pid;

  tok := 'ensaio-tok-1';
  insert into "TokenCompletarCadastro" (paciente_id, token, expira_em) values (pid, tok, now() + interval '1 day');

  -- sem ciencia
  falhou := false;
  begin
    perform public.enviar_proposta_completar_cadastro(tok, null,null,null,null,null,null,null, vazio, null);
  exception when others then falhou := sqlerrm like '%CIENCIA_OBRIGATORIA%'; end;
  if not falhou then raise exception 'FALHA: aceitou envio sem ciencia'; end if;

  -- ciente=false, sem versao, responsavel sem nome
  falhou := false;
  begin perform public.enviar_proposta_completar_cadastro(tok, null,null,null,null,null,null,null, vazio, '{"ciente":false,"versao":"v","declarante":"proprio"}');
  exception when others then falhou := sqlerrm like '%CIENCIA_OBRIGATORIA%'; end;
  if not falhou then raise exception 'FALHA: aceitou ciente=false'; end if;
  falhou := false;
  begin perform public.enviar_proposta_completar_cadastro(tok, null,null,null,null,null,null,null, vazio, '{"ciente":true,"versao":"","declarante":"proprio"}');
  exception when others then falhou := sqlerrm like '%CIENCIA_OBRIGATORIA%'; end;
  if not falhou then raise exception 'FALHA: aceitou sem versao'; end if;
  falhou := false;
  begin perform public.enviar_proposta_completar_cadastro(tok, null,null,null,null,null,null,null, vazio, '{"ciente":true,"versao":"v","declarante":"responsavel","nome":"  "}');
  exception when others then falhou := sqlerrm like '%CIENCIA_OBRIGATORIA%'; end;
  if not falhou then raise exception 'FALHA: aceitou responsavel sem nome'; end if;

  select count(*) into n from "CienciaPrivacidade" where paciente_id = pid;
  if n <> 0 then raise exception 'FALHA: rejeicoes deixaram % registros', n; end if;
  if exists (select 1 from "TokenCompletarCadastro" where token = tok and usado_em is not null) then
    raise exception 'FALHA: token consumido por envio rejeitado';
  end if;
  raise notice 'OK rejeicoes server-side';

  -- envio valido
  perform public.enviar_proposta_completar_cadastro(tok, '11999990000',null,null,null,null,null,null, vazio,
    '{"ciente":true,"versao":"2026-12-28","declarante":"responsavel","nome":"Responsavel Ficticio"}');
  select count(*) into n from "CienciaPrivacidade" where paciente_id = pid and metodo='link' and declarante='responsavel'
    and nome_declarante='Responsavel Ficticio' and versao_texto='2026-12-28' and registrado_por is null;
  if n <> 1 then raise exception 'FALHA: ciencia do link nao gravada (%)', n; end if;
  select count(*) into n from "PropostaCompletarCadastro" where paciente_id = pid;
  if n <> 1 then raise exception 'FALHA: proposta nao gravada'; end if;
  raise notice 'OK envio valido grava proposta + ciencia';

  -- manual pelo dono
  perform set_config('request.jwt.claims', json_build_object('sub', dono, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.registrar_ciencia_manual(pid, '2026-12-28', 'proprio', null);
  select count(*) into n from "CienciaPrivacidade" where paciente_id = pid;
  if n <> 2 then raise exception 'FALHA: dono nao enxerga/registrou (%)', n; end if;
  if (select count(*) from "CienciaPrivacidade" where metodo='manual' and registrado_por = dono) <> 1 then
    raise exception 'FALHA: manual sem registrado_por';
  end if;
  raise notice 'OK manual pelo dono';

  -- escrita direta bloqueada
  falhou := false;
  begin insert into "CienciaPrivacidade" (paciente_id, versao_texto, metodo, declarante) values (pid, 'x', 'manual', 'proprio');
  exception when others then falhou := true; end;
  if not falhou then raise exception 'FALHA: insert direto permitido'; end if;
  reset role;

  -- outro usuario: nao registra nem le (se existir)
  if outro is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', outro, 'role', 'authenticated')::text, true);
    set local role authenticated;
    falhou := false;
    begin perform public.registrar_ciencia_manual(pid, '2026-12-28', 'proprio', null);
    exception when others then falhou := sqlerrm like '%PACIENTE_NAO_ENCONTRADO%'; end;
    if not falhou then raise exception 'FALHA: outro usuario registrou'; end if;
    select count(*) into n from "CienciaPrivacidade" where paciente_id = pid;
    if n <> 0 and not public.is_admin() then raise exception 'FALHA: outro usuario le (%)', n; end if;
    reset role;
    raise notice 'OK isolamento entre profissionais';
  end if;

  -- anon nao le
  set local role anon;
  falhou := false;
  begin perform 1 from "CienciaPrivacidade" limit 1; exception when others then falhou := true; end;
  if not falhou then raise exception 'FALHA: anon le a tabela'; end if;
  reset role;
  raise notice 'OK anon sem acesso';
end $t$;
`;

async function main() {
  const modo = process.argv[2] ?? "ensaio";
  const c = new pg.Client({
    connectionString: `postgresql://postgres.rohulajgyxdangxfurha:${process.env.SUPABASE_DB_PASSWORD}@aws-1-sa-east-1.pooler.supabase.com:5432/postgres`,
    ssl: { rejectUnauthorized: false },
  });
  c.on("notice", (n) => console.log("  ", n.message));
  await c.connect();
  try {
    if (modo === "aplicar") {
      await c.query(`begin;\n${migration}\ncommit;`);
      console.log("migration aplicada (commit)");
    } else {
      const corpo = modo === "red" ? asserts : `${migration}\n${asserts}\n-- reaplicar nao pode quebrar\n${migration}`;
      await c.query(`begin;\n${corpo}\nrollback;`);
      console.log("ENSAIO OK (rollback)");
    }
  } catch (e) {
    await c.query("rollback").catch(() => {});
    console.log("ENSAIO FALHOU:", e.message);
    process.exitCode = 1;
  } finally {
    await c.end();
  }
}
main();
