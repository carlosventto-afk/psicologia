// Ensaio da migration de expurgo do histórico do agente, num ÚNICO bloco SQL.
//   node --env-file=.env.local scripts/ensaio-expurgo-historico.mjs          -> ensaio com rollback
//   node --env-file=.env.local scripts/ensaio-expurgo-historico.mjs aplicar  -> só a migration, com commit
// Os testes nunca ficam dentro do bloco confirmado: no modo "aplicar" não há dado de teste.
import fs from "node:fs";
import pg from "pg";

const migration = fs.readFileSync(new URL("../../supabase/migrations/20261228000001_expurgo_historico_agente.sql", import.meta.url), "utf8");

const asserts = `
do $t$
declare r jsonb; n int; j int; agenda text;
begin
  insert into n8n_chat_histories (session_id, message, criado_em) values
    ('ensaio-lgpd', '{"t":"29d"}', now() - interval '29 days'),
    ('ensaio-lgpd', '{"t":"31d"}', now() - interval '31 days');
  insert into n8n_chat_histories (session_id, message) values ('ensaio-lgpd', '{"t":"sem-data"}');
  insert into agent_audit_log (whatsapp_number, tool_name, parametros, resultado, sucesso, criado_em) values
    ('5500000000000', 'ensaio', '{}', '{}', true, now() - interval '89 days'),
    ('5500000000000', 'ensaio', '{}', '{}', true, now() - interval '91 days');

  select count(*) into n from n8n_chat_histories where session_id='ensaio-lgpd' and criado_em > now() - interval '1 minute';
  if n <> 1 then raise exception 'FALHA: linha sem data deveria receber now() (achou %)', n; end if;

  r := public.expurgar_historico_agente();
  select count(*) into n from n8n_chat_histories where session_id='ensaio-lgpd';
  if n <> 2 then raise exception 'FALHA: sobraram % linhas de chat (esperado 2)', n; end if;
  select count(*) into n from agent_audit_log where whatsapp_number='5500000000000';
  if n <> 1 then raise exception 'FALHA: sobraram % linhas de log (esperado 1)', n; end if;
  if (r->>'chat')::int < 1 or (r->>'auditoria')::int < 1 then raise exception 'FALHA: retorno %', r; end if;
  raise notice 'OK limites 30/90 dias e data automatica; retorno %', r;

  if has_function_privilege('anon', 'public.expurgar_historico_agente(int,int)', 'execute')
     or has_function_privilege('authenticated', 'public.expurgar_historico_agente(int,int)', 'execute')
     or not has_function_privilege('service_role', 'public.expurgar_historico_agente(int,int)', 'execute')
  then raise exception 'FALHA: permissoes de execute'; end if;
  raise notice 'OK permissoes: so service_role executa';

  select count(*), max(schedule) into j, agenda from cron.job where jobname='expurgo-historico-agente';
  if j <> 1 or agenda <> '0 6 * * *' then raise exception 'FALHA: job (% / %)', j, agenda; end if;
  raise notice 'OK job agendado: %', agenda;
end $t$;
`;

const reaplicar = `-- reaplicar a migration não pode duplicar nada\n${migration}\ndo $t$ declare j int; begin select count(*) into j from cron.job where jobname='expurgo-historico-agente'; if j <> 1 then raise exception 'FALHA: reaplicar duplicou o job (%)', j; end if; raise notice 'OK reaplicar nao duplica'; end $t$;`;

async function main() {
  const aplicar = process.argv[2] === "aplicar";
  const c = new pg.Client({
    connectionString: `postgresql://postgres.rohulajgyxdangxfurha:${process.env.SUPABASE_DB_PASSWORD}@aws-1-sa-east-1.pooler.supabase.com:5432/postgres`,
    ssl: { rejectUnauthorized: false },
  });
  c.on("notice", (n) => console.log(n.message));
  await c.connect();
  const sql = aplicar
    ? `begin; set local lock_timeout='5s'; set local statement_timeout='60s';\n${migration}\ncommit;`
    : `begin; set local lock_timeout='5s'; set local statement_timeout='60s';\n${migration}\n${asserts}\n${reaplicar}\nrollback;`;
  try {
    await c.query(sql);
    console.log(aplicar ? "Migration aplicada." : "Ensaio concluido (revertido).");
  } catch (e) {
    console.log("FALHOU:", e.message);
    try { await c.query("rollback"); } catch {}
    process.exitCode = 1;
  }
  await c.end();
}
main();
