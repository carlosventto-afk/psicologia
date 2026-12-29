// Ensaio da migration de titular e guarda, num UNICO bloco SQL com rollback.
//   node --env-file=.env.local scripts/ensaio-titular-guarda.mjs         -> migration + asserts, rollback
//   node --env-file=.env.local scripts/ensaio-titular-guarda.mjs red     -> so asserts (sem migration), deve falhar
//   node --env-file=.env.local scripts/ensaio-titular-guarda.mjs aplicar -> so a migration, com commit
// Dados de teste (com datas antigas) existem apenas dentro do bloco que sofre rollback.
import fs from "node:fs";
import pg from "pg";

const migration = fs.readFileSync(new URL("../../supabase/migrations/20261229000002_titular_e_guarda.sql", import.meta.url), "utf8");

const asserts = `
do $t$
declare
  dono uuid; outro uuid; p_ativo bigint; p_recente bigint; p_velho bigint; n int; msg text;
begin
  select id into dono from auth.users order by created_at limit 1;
  select id into outro from auth.users where id <> dono order by created_at limit 1;

  insert into "Paciente" (nome, owner, ativo, cpf, telefone, email, observacoes) values ('Ensaio Ativo', dono, true, '11122233344', '11999990000', 'a@example.invalid', 'obs') returning id into p_ativo;
  insert into "Paciente" (nome, owner, ativo) values ('Ensaio Recente', dono, false) returning id into p_recente;
  insert into "Paciente" (nome, owner, ativo, cpf, telefone, email, observacoes, created_at)
    values ('Ensaio Velho', dono, false, '55566677788', '11988880000', 'v@example.invalid', 'obs', now() - interval '30 years') returning id into p_velho;

  insert into "Sessao" (paciente, owner, data, horario, valor, anotacoes) values
    (p_ativo, dono, (now() - interval '21 years')::date, '10:00', 100, 'nota ativo'),
    (p_recente, dono, (now() - interval '1 year')::date, '10:00', 100, 'nota recente'),
    (p_velho, dono, (now() - interval '21 years')::date, '10:00', 100, 'nota velha');
  insert into "Anamnese" (paciente, queixa_inicial) values (p_velho, 'queixa sigilosa');
  update "Anamnese" set atualizado_em = now() - interval '21 years' where paciente = p_velho;
  insert into "ResponsavelFinanceiro" (nome, cpf_cnpj, owner, paciente_vinculado) values ('Ensaio Velho', '55566677788', dono, p_velho);
  insert into "Cobranca" (owner, paciente, responsavel_financeiro, valor_total, tipo_documento)
    values (dono, p_velho, (select id from "ResponsavelFinanceiro" where paciente_vinculado = p_velho), 100, 'recibo');
  insert into "CienciaPrivacidade" (paciente_id, versao_texto, metodo, declarante) values (p_velho, 'v', 'manual', 'proprio');

  perform set_config('request.jwt.claims', json_build_object('sub', dono, 'role', 'authenticated')::text, true);
  set local role authenticated;

  -- ultimo registro = sessao/anamnese mais recente
  if (select extract(year from age(now(), public.ultimo_registro_clinico(p_recente)))) <> 1 then
    raise exception 'FALHA: ultimo registro do paciente recente'; end if;
  if (select extract(year from age(now(), public.ultimo_registro_clinico(p_velho)))) < 20 then
    raise exception 'FALHA: ultimo registro do paciente velho'; end if;

  -- ativo: recusa
  begin perform public.anonimizar_paciente(p_ativo); raise exception 'FALHA: anonimizou paciente ativo';
  exception when others then if sqlerrm not like '%PACIENTE_ATIVO%' then raise; end if; end;
  -- guarda vigente: recusa
  begin perform public.anonimizar_paciente(p_recente); raise exception 'FALHA: anonimizou com guarda vigente';
  exception when others then if sqlerrm not like '%GUARDA_VIGENTE%' then raise; end if; end;
  -- prazo invalido
  begin perform public.anonimizar_paciente(p_velho, 0); raise exception 'FALHA: aceitou prazo 0';
  exception when others then if sqlerrm not like '%PRAZO_INVALIDO%' then raise; end if; end;
  raise notice 'OK recusas (ativo, guarda vigente, prazo invalido)';

  -- sessao nova num paciente velho reinicia a guarda
  reset role;
  insert into "Sessao" (paciente, owner, data, horario, valor) values (p_velho, dono, current_date, '11:00', 100);
  perform set_config('request.jwt.claims', json_build_object('sub', dono, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin perform public.anonimizar_paciente(p_velho); raise exception 'FALHA: ignorou sessao recente';
  exception when others then if sqlerrm not like '%GUARDA_VIGENTE%' then raise; end if; end;
  reset role;
  delete from "Sessao" where paciente = p_velho and data = current_date;
  raise notice 'OK sessao recente reinicia a guarda';

  -- outro profissional: recusa
  if outro is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', outro, 'role', 'authenticated')::text, true);
    set local role authenticated;
    begin perform public.anonimizar_paciente(p_velho); raise exception 'FALHA: outro profissional anonimizou';
    exception when others then if sqlerrm not like '%PACIENTE_NAO_ENCONTRADO%' then raise; end if; end;
    begin perform public.registrar_exportacao_paciente(p_velho); raise exception 'FALHA: outro profissional exportou';
    exception when others then if sqlerrm not like '%PACIENTE_NAO_ENCONTRADO%' then raise; end if; end;
    reset role;
    raise notice 'OK isolamento entre profissionais';
  end if;

  -- anonimiza de verdade
  perform set_config('request.jwt.claims', json_build_object('sub', dono, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.anonimizar_paciente(p_velho);
  perform public.registrar_exportacao_paciente(p_recente);
  reset role;

  if not exists (select 1 from "Paciente" where id = p_velho and nome = 'Paciente anonimizado #' || p_velho
      and cpf is null and telefone is null and email is null and observacoes is null) then
    raise exception 'FALHA: paciente nao anonimizado'; end if;
  if exists (select 1 from "Anamnese" where paciente = p_velho) then raise exception 'FALHA: anamnese ficou'; end if;
  if exists (select 1 from "Sessao" where paciente = p_velho and anotacoes is not null) then raise exception 'FALHA: anotacao ficou'; end if;
  select count(*) into n from "Sessao" where paciente = p_velho; if n <> 1 then raise exception 'FALHA: sessao apagada (%)', n; end if;
  select count(*) into n from "Cobranca" where paciente = p_velho; if n <> 1 then raise exception 'FALHA: cobranca apagada'; end if;
  if exists (select 1 from "ResponsavelFinanceiro" where paciente_vinculado = p_velho and (cpf_cnpj is not null or nome <> 'Paciente anonimizado #' || p_velho)) then
    raise exception 'FALHA: responsavel proprio nao anonimizado'; end if;
  if exists (select 1 from "CienciaPrivacidade" where paciente_id = p_velho) then raise exception 'FALHA: ciencia ficou'; end if;
  select count(*) into n from "EventoTitular" where paciente_id = p_velho and tipo = 'anonimizacao' and registrado_por = dono;
  if n <> 1 then raise exception 'FALHA: evento de anonimizacao'; end if;
  select count(*) into n from "EventoTitular" where paciente_id = p_recente and tipo = 'exportacao' and registrado_por = dono;
  if n <> 1 then raise exception 'FALHA: evento de exportacao'; end if;
  raise notice 'OK anonimizacao preserva sessao/cobranca e registra eventos';

  -- escrita direta negada e anon sem acesso
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', dono, 'role', 'authenticated')::text, true);
  begin insert into "EventoTitular" (paciente_id, tipo) values (p_velho, 'exportacao'); raise exception 'FALHA: insert direto';
  exception when others then if sqlerrm like 'FALHA%' then raise; end if; end;
  reset role;
  set local role anon;
  begin perform 1 from "EventoTitular" limit 1; raise exception 'FALHA: anon le eventos';
  exception when others then if sqlerrm like 'FALHA%' then raise; end if; end;
  reset role;
  raise notice 'OK escrita direta negada e anon sem acesso';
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
