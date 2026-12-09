// Aplica UMA migration no banco de produção, numa transação (tudo ou nada), e
// confere no fim que a migration não deixou nenhuma tabela NOVA de "public" sem RLS
// (tabelas que já estavam sem RLS antes são só avisadas, não travam a aplicação).
//
//   node scripts/aplicar_migration.mjs supabase/migrations/<arquivo>.sql
//
// Usa SUPABASE_DB_PASSWORD do ambiente. Não imprime senhas nem dados. Ensaie antes
// com um script de rollback (ex.: scripts/ensaiar_cobranca_envio.mjs).
import fs from "node:fs";
import pg from "pg";

const arquivo = process.argv[2];
if (!arquivo) {
  console.error("Uso: node scripts/aplicar_migration.mjs supabase/migrations/<arquivo>.sql");
  process.exitCode = 1;
} else {
  await main(arquivo);
}

async function conectar() {
  const senha = encodeURIComponent(process.env.SUPABASE_DB_PASSWORD ?? "");
  const urls = [
    `postgresql://postgres:${senha}@db.rohulajgyxdangxfurha.supabase.co:5432/postgres`,
    `postgresql://postgres.rohulajgyxdangxfurha:${senha}@aws-1-sa-east-1.pooler.supabase.com:5432/postgres`,
  ];
  for (const url of urls) {
    const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 15000 });
    try {
      await client.connect();
      return client;
    } catch (e) {
      console.log(`conexão falhou (${e.code ?? e.message.split("\n")[0]}), tentando a próxima`);
    }
  }
  throw new Error("Não foi possível conectar ao banco.");
}

async function tabelasSemRls(client) {
  const { rows } = await client.query(`
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
    order by 1
  `);
  return rows.map((r) => r.relname);
}

async function main(caminho) {
  const sql = fs.readFileSync(caminho, "utf8");
  if (/\b(commit|rollback)\s*;/i.test(sql.replace(/--.*$/gm, ""))) {
    throw new Error("A migration tem controle de transação próprio; não dá para aplicá-la com segurança aqui.");
  }
  const client = await conectar();
  try {
    await client.query("begin");
    await client.query("set local lock_timeout = '5s'");
    await client.query("set local statement_timeout = '30s'");
    const antes = await tabelasSemRls(client);
    await client.query(sql);
    const depois = await tabelasSemRls(client);
    const novas = depois.filter((t) => !antes.includes(t));
    if (novas.length > 0) {
      throw new Error(`A migration deixou tabelas novas sem RLS: ${novas.join(", ")}.`);
    }
    await client.query("commit");
    console.log(`OK: ${caminho} aplicada; nenhuma tabela nova ficou sem RLS.`);
    if (depois.length > 0) {
      console.log(`AVISO: já estavam sem RLS antes (não são desta migration): ${depois.join(", ")}.`);
    }
  } catch (e) {
    await client.query("rollback").catch(() => {});
    console.error(`ERRO, nada foi aplicado: ${e.message}`);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}
