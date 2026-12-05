// Confere se o banco registra "hoje" como o dia em Brasília: nas funções do
// assistente de WhatsApp e no padrão de Recibo.data_emissao.
//
// Nada fica gravado: dados fictícios e chamadas acontecem numa transação que é
// sempre desfeita. Para o teste valer a qualquer hora, o fuso da conexão é
// forçado para um em que o dia é diferente do de Brasília.
//
//   DATABASE_URL=... node scripts/verificar_hoje_banco.mjs
//   DATABASE_URL=... node scripts/verificar_hoje_banco.mjs supabase/migrations/arquivo.sql
//
// Com um arquivo, ele é executado dentro da mesma transação antes dos testes:
// ensaio da migration sem aplicá-la.
import fs from "node:fs";
import pg from "pg";

const NUMERO = `55009${String(Date.now()).slice(-8)}`; // DDD 00 não existe

const migration = process.argv[2] ? fs.readFileSync(process.argv[2], "utf8") : null;
if (migration && /\b(commit|rollback)\s*;/i.test(migration.replace(/--.*$/gm, ""))) {
  throw new Error("A migration tem controle de transação: o ensaio não conseguiria desfazê-la.");
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const relatorio = [];
const um = async (sql, args) => (await client.query(sql, args)).rows[0];

async function main() {
  await client.connect();
  try {
    await client.query("begin");
    await client.query("set local lock_timeout = '5s'");
    await client.query("set local statement_timeout = '20s'");
    if (migration) await client.query(migration);

    const { fuso, brasilia } = await um(
      `select case when (now() at time zone 'Pacific/Kiritimati')::date <> (now() at time zone 'America/Sao_Paulo')::date
                   then 'Pacific/Kiritimati' else 'Etc/GMT+12' end as fuso,
              (now() at time zone 'America/Sao_Paulo')::date::text as brasilia`,
    );
    await client.query(`set local timezone = '${fuso}'`);
    const { conexao } = await um("select current_date::text as conexao");
    console.log(`Em Brasília é ${brasilia}; para a conexão (${fuso}) é ${conexao}.`);
    const ok = (nome, data) => {
      relatorio.push(data === brasilia);
      console.log(`${data === brasilia ? "PASS" : "FAIL"} ${nome} — ${data}`);
    };

    const { dono } = await um("insert into auth.users (id) values (gen_random_uuid()) returning id as dono");
    await client.query(
      `insert into "Usuarios" (id_user, nome, contato, whatsapp_number, whatsapp_verified)
       values ($1, 'Teste Data', 11999990000, $2, true)`,
      [dono, NUMERO],
    );
    const id = async (sql, args) => (await um(`${sql} returning id`, args)).id;
    const consultorio = await id(`insert into "Consultorio" (owner, nome) values ($1, 'Sala Teste')`, [dono]);
    const conta = await id(`insert into "ContaFinanceira" (owner, nome) values ($1, 'Conta Teste')`, [dono]);
    const paciente = await id(
      `insert into "Paciente" (owner, nome, consultorio) values ($1, 'Paciente Teste', $2)`,
      [dono, consultorio],
    );
    await client.query(
      `insert into "ResponsavelFinanceiro" (owner, nome, paciente_vinculado)
       select $1, 'Paciente Teste', $2
        where not exists (select 1 from "ResponsavelFinanceiro" where paciente_vinculado = $2)`,
      [dono, paciente],
    );
    const sessao = await id(
      `insert into "Sessao" (owner, paciente, data, valor) values ($1, $2, $3, 100)`,
      [dono, paciente, brasilia],
    );

    const recibo = (await um("select agent_gerar_recibo($1, $2) as id", [NUMERO, sessao])).id;
    ok("recibo pelo assistente", (await um(`select data_emissao::text as d from "Recibo" where id = $1`, [recibo])).d);

    const semData = await id(
      `insert into "Recibo" (owner, sessao, consultorio, paciente) values ($1, $2, $3, $4)`,
      [dono, sessao, consultorio, paciente],
    );
    ok("recibo gravado sem data", (await um(`select data_emissao::text as d from "Recibo" where id = $1`, [semData])).d);

    const despesa = (await um("select agent_registrar_lancamento_despesa($1, 'Despesa teste', 10) as id", [NUMERO])).id;
    ok("despesa sem data informada", (await um(`select data::date::text as d from "LancamentoFinanceiro" where id = $1`, [despesa])).d);

    const pago = (await um("select agent_registrar_pagamento_sessao($1, $2, 100, 'Pix', $3) as r", [NUMERO, sessao, conta])).r;
    ok("recebimento pelo assistente", (await um(`select data_recebimento::text as d from "Recebimento" where id = $1`, [pago.pagamento_id])).d);
    ok("lançamento do recebimento", (await um(`select data::date::text as d from "LancamentoFinanceiro" where id = $1`, [pago.lancamento_id])).d);
  } finally {
    await client.query("rollback");
    const { sobrou } = await um(`select count(*)::int as sobrou from "Usuarios" where whatsapp_number = $1`, [NUMERO]);
    console.log(sobrou === 0 ? "Nada ficou gravado." : `ATENÇÃO: sobrou usuário de teste (${NUMERO}).`);
    await client.end();
  }
  const falhas = relatorio.filter((passou) => !passou).length;
  console.log(`\n${relatorio.length - falhas}/${relatorio.length} verificações passaram.`);
  process.exitCode = falhas || relatorio.length === 0 ? 1 : 0;
}

main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
