// Ensaio da migration do Receita Saude (Rebots) no banco de PRODUCAO, numa transacao
// que e SEMPRE desfeita (rollback): nada fica gravado.
//
//   node scripts/ensaiar_receita_saude.mjs [caminho-de-outra-migration.sql]
//
// Roda a migration 20261221000001_receita_saude.sql DUAS vezes dentro da transacao (a
// segunda prova que ela e re-executavel), cria dados ficticios (contas @example.invalid,
// CPF nenhum) e confere: colunas, RLS, grants, indice unico parcial, gatilhos (e a ordem
// deles em relacao aos de cobranca/NFS-e) e o acesso de cada papel (anon; authenticated
// com o "sub" da conta; postgres para a preparacao). O argumento opcional so serve para
// ensaiar uma variante da migration (teste de mutacao das verificacoes).
//
// Imprime so o nome de cada verificacao, PASS/FAIL, contagens e codigos SQLSTATE. Usa
// SUPABASE_DB_PASSWORD do ambiente. Nao aplica a migration de verdade: isso e com
// scripts/aplicar_migration.mjs, depois da aprovacao do dono.
//
// Por que uma mensagem so: a migration cria FK e gatilhos em "Recebimento",
// "RecebimentoSessao", "Paciente" e auth.users, o que trava essas tabelas em producao
// enquanto a transacao esta aberta. Uma ida e volta por verificacao ja deixou
// Consultorio/auth.users travados por minutos (2026-12-08). Por isso:
//   1. as verificacoes sao declaradas em JS e viram UM bloco DO (cada passo num bloco
//      BEGIN/EXCEPTION, que e um savepoint); o resultado volta como NOTICEs so com o
//      SQLSTATE, o numero de linhas e o valor "n", e o JS compara com o esperado;
//   2. a transacao INTEIRA vai ao servidor numa unica mensagem (protocolo simples, sem
//      parametros): begin; set local ...; migration; migration; bloco DO; rollback. O
//      servidor abre e fecha a transacao sem esperar o cliente, entao o tempo com os
//      bloqueios e so o de execucao e nao depende da rede. Se uma migration falhar, a
//      mensagem para ali e o script diz qual (pelo marcador) e o SQLSTATE.
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";

const MIGRATION_PADRAO = new URL("../supabase/migrations/20261221000001_receita_saude.sql", import.meta.url);
const MIGRATION = process.argv[2] ? pathToFileURL(path.resolve(process.argv[2])) : MIGRATION_PADRAO;

const T_EMISSOR = "ReceitaSaudeEmissor";
const T_RECIBO = "ReciboReceitaSaude";
const T_PROC = "ReceitaSaudeProcessamento";
const T_TOKEN = "ReceitaSaudeToken";
const TABELAS = [T_EMISSOR, T_RECIBO, T_PROC, T_TOKEN];

const GATILHOS = {
  recDelete: "Recebimento_aa_recibo_receita_saude_bloqueia_delete",
  recUpdate: "Recebimento_aa_recibo_receita_saude_bloqueia_update",
  linDelete: "RecebimentoSessao_aa_recibo_receita_saude_bloqueia_delete",
  linUpdate: "RecebimentoSessao_aa_recibo_receita_saude_bloqueia_update",
};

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
      console.log(`conexao falhou (${e.code ?? e.message.split("\n")[0]}), tentando a proxima`);
    }
  }
  throw new Error("Nao foi possivel conectar ao banco.");
}

// ---------------------------------------------------------------------------
// Infra do ensaio
// ---------------------------------------------------------------------------

let falhas = 0;

function resultado(nome, passou, detalhe) {
  console.log(`${passou ? "PASS" : "FAIL"}  ${nome}${detalhe ? `  [${detalhe}]` : ""}`);
  if (!passou) falhas++;
}

// Literal SQL (standard_conforming_strings ligado no Supabase). So valores gerados aqui
// mesmo (uuids, textos fixos).
const lit = (v) => (v === null || v === undefined ? "null" : `'${String(v).replace(/'/g, "''")}'`);
// Id guardado por um passo anterior (bigint), lido dentro do bloco DO.
const id = (chave) => `nullif(current_setting('ensaio.${chave}', true), '')::bigint`;

const verificacoes = [];

// item: { rotulo, papel: 'postgres'|'anon'|'authenticated', uid, sql,
//         espera: '<SQLSTATE>' | 'RECIBO' | { linhas: n } | { n: valor }, guardar: '<chave do id>' }
// requer: chaves de ids que precisam existir (senao a verificacao falha sem rodar, para
// nenhum "0 linhas" passar por falta de dado).
function verificar(nome, itens, { requer = [] } = {}) {
  verificacoes.push({ nome, itens, requer });
}

function passoSql(vi, ii, item) {
  const retorna = /^\s*select\b|\breturning\b/i.test(item.sql);
  const linhas = [];
  linhas.push("  v_code := null; v_json := null; v_rc := null;");
  linhas.push("  begin");
  if (item.papel !== "postgres") {
    const claims = item.uid ? { sub: item.uid, role: item.papel } : { role: item.papel };
    linhas.push(`    perform set_config('request.jwt.claims', ${lit(JSON.stringify(claims))}, true);`);
    linhas.push(item.papel === "anon" ? "    set local role anon;" : "    set local role authenticated;");
  }
  if (retorna) {
    linhas.push(`    execute ${lit(item.sql)} into v_rec;`);
    linhas.push("    get diagnostics v_rc = row_count;");
    linhas.push("    v_json := to_jsonb(v_rec);");
  } else {
    linhas.push(`    execute ${lit(item.sql)};`);
    linhas.push("    get diagnostics v_rc = row_count;");
  }
  if (item.guardar) {
    linhas.push(`    perform set_config('ensaio.${item.guardar}', coalesce(v_json->>'id', ''), true);`);
  }
  linhas.push("  exception when others then");
  linhas.push("    v_code := sqlstate;");
  // Recusa dos gatilhos: devolve so o codigo RECIBO (a mensagem e um texto fixo da
  // migration). Qualquer outra mensagem fica de fora.
  linhas.push(
    "    if sqlstate = 'P0001' and sqlerrm like 'RECIBO: cancele o recibo do Receita Saúde antes de %.' then v_code := 'RECIBO'; end if;",
  );
  linhas.push("  end;");
  linhas.push("  reset role;");
  linhas.push("  perform set_config('request.jwt.claims', '', true);");
  linhas.push(
    `  raise notice 'ensaio|${vi}|${ii}|%|%|%', coalesce(v_code, 'ok'), coalesce(v_rc::text, ''), coalesce(v_json->>'n', '');`,
  );
  return linhas.join("\n");
}

function blocoDo() {
  const partes = [];
  verificacoes.forEach((v, vi) => {
    const itens = v.itens.map((item, ii) => passoSql(vi, ii, item)).join("\n");
    if (v.requer.length === 0) {
      partes.push(itens);
      return;
    }
    const faltas = v.requer
      .map((k) => `case when coalesce(current_setting('ensaio.${k}', true), '') = '' then ${lit(k)} end`)
      .join(", ");
    partes.push(
      [
        `  v_falta := array_remove(array[${faltas}]::text[], null);`,
        "  if cardinality(v_falta) > 0 then",
        `    raise notice 'ensaio|${vi}|pre|%', array_to_string(v_falta, ',');`,
        "  else",
        itens,
        "  end if;",
      ].join("\n"),
    );
  });
  return [
    "do $ensaio$",
    "declare",
    "  v_rec record;",
    "  v_json jsonb;",
    "  v_rc bigint;",
    "  v_code text;",
    "  v_falta text[];",
    "begin",
    partes.join("\n"),
    // Tempo da transacao no servidor, do begin ate aqui (now() e o inicio dela).
    "  raise notice 'ensaio-tempo|%', (extract(epoch from clock_timestamp() - now()) * 1000)::int;",
    "end;",
    "$ensaio$;",
  ].join("\n");
}

function avaliar(item, r) {
  const e = item.espera;
  if (!r) return { passou: false, obtido: "nao rodou" };
  if (r.code !== "ok") return { passou: typeof e === "string" && e === r.code, obtido: r.code };
  if (typeof e === "string") return { passou: false, obtido: `aceito (${r.rc} linha(s))` };
  if ("n" in e) return { passou: r.n !== "" && Number(r.n) === e.n, obtido: `n=${r.n === "" ? "nulo" : r.n}` };
  return { passou: Number(r.rc) === e.linhas, obtido: `${r.rc} linha(s)` };
}

function relatar(notices) {
  const res = new Map();
  for (const m of notices) {
    const [, vi, ii, code, rc, n] = m.split("|");
    res.set(`${vi}|${ii}`, ii === "pre" ? { faltas: code } : { code, rc, n });
  }
  verificacoes.forEach((v, vi) => {
    const pre = res.get(`${vi}|pre`);
    if (pre) {
      resultado(v.nome, false, `pre-condicao ausente: ${pre.faltas}`);
      return;
    }
    let tudo = true;
    const partes = v.itens.map((item, ii) => {
      const a = avaliar(item, res.get(`${vi}|${ii}`));
      tudo &&= a.passou;
      return `${item.rotulo}: ${a.obtido}`;
    });
    resultado(v.nome, tudo, partes.join("; "));
  });
}

// ---------------------------------------------------------------------------
// Execucao
// ---------------------------------------------------------------------------

async function main() {
  // Sem a migration nao ha o que ensaiar: nem chega a abrir conexao com producao.
  if (!fs.existsSync(MIGRATION)) {
    resultado("arquivo da migration existe", false, `ausente: ${path.basename(MIGRATION.pathname)}`);
    console.log("\nENSAIO FALHOU (1 FAIL)");
    process.exitCode = 1;
    return;
  }

  declararVerificacoes();
  const bloco = blocoDo();

  let client;
  try {
    client = await conectar();
  } catch (e) {
    console.error(`ERRO: ${e.message}`);
    process.exitCode = 1;
    return;
  }
  const notices = [];
  const partesVistas = []; // nomes das partes da mensagem que ja comecaram (NOTICEs de marcador)
  let tempoServidorMs = null;
  client.on("notice", (m) => {
    if (m.message?.startsWith("ensaio|")) notices.push(m.message);
    else if (m.message?.startsWith("ensaio-parte|")) partesVistas.push(m.message.slice("ensaio-parte|".length));
    else if (m.message?.startsWith("ensaio-tempo|")) tempoServidorMs = Number(m.message.split("|")[1]);
  });

  // A mensagem unica: begin, limites, migration (2 vezes), bloco DO e rollback. As partes
  // sao separadas por "\n;\n" (uma migration que termine em comentario de linha nao engole
  // a seguinte; ";" sozinho e comando vazio). Antes de cada parte vai um NOTICE com o nome
  // dela: se a mensagem parar no meio, o ultimo NOTICE diz onde.
  const marcador = (nome) => `do $marca$ begin raise notice ${lit(`ensaio-parte|${nome}`)}; end $marca$`;
  const sqlMigration = fs.readFileSync(MIGRATION, "utf8");
  const comandos = [
    "begin",
    marcador("limites"),
    "set local lock_timeout = '5s'; set local statement_timeout = '30s'; set local idle_in_transaction_session_timeout = '10s'",
    marcador("migration (1a execucao)"),
    sqlMigration,
    marcador("migration (2a execucao, re-executavel)"),
    sqlMigration,
    marcador("bloco das verificacoes"),
    bloco,
    "rollback",
  ];
  const mensagem = comandos.join("\n;\n");

  let concluida = false; // a mensagem chegou ao fim: o rollback dela ja desfez tudo
  let abertaMs = null;
  const antes = Date.now();
  try {
    await client.query(mensagem);
    concluida = true;
    abertaMs = Date.now() - antes;
    // Se uma migration falhasse, a mensagem pararia nela e cairia no catch.
    resultado("migration roda duas vezes na transacao (re-executavel)", true, "");
    relatar(notices);
  } catch (e) {
    resultado(
      "mensagem unica da transacao (migration e verificacoes)",
      false,
      `parou em: ${partesVistas.at(-1) ?? "antes do begin"}; SQLSTATE ${e.code ?? "sem-codigo"}`,
    );
  } finally {
    if (!concluida) {
      // A mensagem parou no meio: a transacao continua aberta, abortada, segurando os
      // bloqueios ate este rollback (o idle_in_transaction_session_timeout de 10 s e a
      // rede de seguranca se o cliente morrer).
      await client.query("rollback").catch(() => {});
      abertaMs = Date.now() - antes;
    }
    console.log("a transacao foi desfeita (rollback)");
    console.log(
      `(transacao aberta por ${abertaMs} ms vista do cliente${
        tempoServidorMs === null ? "" : `, ${tempoServidorMs} ms no servidor ate o fim das verificacoes`
      }; numa unica mensagem)`,
    );
    await client.end().catch(() => {});
  }

  console.log(falhas === 0 ? "\nENSAIO OK" : `\nENSAIO FALHOU (${falhas} FAIL)`);
  if (falhas > 0) process.exitCode = 1;
}

// ---------------------------------------------------------------------------
// Verificacoes
// ---------------------------------------------------------------------------

function declararVerificacoes() {
  const sufixo = crypto.randomBytes(4).toString("hex");
  const contas = { A: "profissional-a", B: "profissional-b", ADM: "admin" };
  const u = {};
  for (const chave of Object.keys(contas)) u[chave] = crypto.randomUUID();
  const email = (chave) => `ensaio-recibo-${contas[chave]}-${sufixo}@example.invalid`;
  // Usuarios.contato e unico e obrigatorio: numeros negativos (nunca um telefone real).
  const contatoAdm = -crypto.randomInt(1_000_000, 1_000_000_000) * 100;

  const postgres = (rotulo, sql, espera, guardar) => ({ rotulo, papel: "postgres", sql, espera, guardar });
  const como = (chave) => (chave === "anon" ? { papel: "anon" } : { papel: "authenticated", uid: u[chave] });
  const chamar = (rotulo, chave, sql, espera, guardar) => ({ rotulo, ...como(chave), sql, espera, guardar });
  const ref = (nome) => `to_regclass('public."${nome}"')`;

  // Recibo inserido como postgres (o servico real usa a chave de servico).
  const novoRecibo = (rotulo, { rec, pac, status = "fila", reenv = false, owner = u.A, ambiente = "sandbox", guardar, espera = { linhas: 1 } }) =>
    postgres(
      rotulo,
      `insert into "${T_RECIBO}" (owner, recebimento, paciente, ambiente, status, erro_reenviavel) values (${lit(owner)}, ${rec}, ${pac}, ${lit(ambiente)}, ${lit(status)}, ${reenv}) returning id`,
      espera,
      guardar,
    );

  // -------------------------------------------------------------------------
  // 1. Preparacao (postgres): contas, pacientes, recebimentos e linhas ficticios
  // -------------------------------------------------------------------------
  const STATUS_MATRIZ = [
    // [rotulo, status do primeiro, erro_reenviavel, o segundo 'fila' no mesmo par deve ser...]
    ["fila", "fila", false, "23505"],
    ["processando", "processando", false, "23505"],
    ["emitido", "emitido", false, "23505"],
    ["cancelando", "cancelando", false, "23505"],
    ["erro reenviavel", "erro", true, "23505"],
    ["erro definitivo", "erro", false, { linhas: 1 }],
    ["cancelado", "cancelado", false, { linhas: 1 }],
  ];

  verificar("preparacao: contas, pacientes, recebimentos e linhas ficticios", [
    ...Object.keys(contas).map((chave) =>
      postgres(`auth ${chave}`, `insert into auth.users (id, aud, role, email) values (${lit(u[chave])}, 'authenticated', 'authenticated', ${lit(email(chave))})`, { linhas: 1 }),
    ),
    postgres(
      "Usuarios ADM (admin)",
      `insert into "Usuarios" (id_user, nome, email, role, contato) values (${lit(u.ADM)}, 'Ensaio admin', ${lit(email("ADM"))}, 'admin', ${contatoAdm})`,
      { linhas: 1 },
    ),
    postgres("Paciente pA1", `insert into "Paciente" (owner, nome, documento) values (${lit(u.A)}, 'Ensaio Paciente A1', 'recibo') returning id`, { linhas: 1 }, "pa1"),
    postgres("Paciente pA2", `insert into "Paciente" (owner, nome, documento) values (${lit(u.A)}, 'Ensaio Paciente A2', 'recibo') returning id`, { linhas: 1 }, "pa2"),
    postgres("Paciente pB1", `insert into "Paciente" (owner, nome, documento) values (${lit(u.B)}, 'Ensaio Paciente B1', 'recibo') returning id`, { linhas: 1 }, "pb1"),
    ...STATUS_MATRIZ.map(([nome], i) =>
      postgres(`Paciente da matriz (${nome})`, `insert into "Paciente" (owner, nome, documento) values (${lit(u.A)}, ${lit(`Ensaio Matriz ${i}`)}, 'recibo') returning id`, { linhas: 1 }, `pm${i}`),
    ),
    postgres("ResponsavelFinanceiro", `insert into "ResponsavelFinanceiro" (owner, nome) values (${lit(u.A)}, 'Ensaio Responsavel') returning id`, { linhas: 1 }, "rf"),
    postgres("ContaFinanceira", `insert into "ContaFinanceira" (owner, nome) values (${lit(u.A)}, 'Ensaio Conta') returning id`, { linhas: 1 }, "cf"),
    ...[1, 2, 3].map((n) =>
      postgres(`LancamentoFinanceiro ${n}`, `insert into "LancamentoFinanceiro" (owner, descricao, valor, tipo, conta) values (${lit(u.A)}, 'Ensaio', 100, 'Receita', ${id("cf")}) returning id`, { linhas: 1 }, `lc${n}`),
    ),
    ...[1, 2, 3].map((n) =>
      postgres(
        `Recebimento rec${n}`,
        `insert into "Recebimento" (owner, paciente, responsavel_financeiro, data_recebimento, valor_total, forma_pagamento, conta, lancamento) values (${lit(u.A)}, ${id("pa1")}, ${id("rf")}, '2026-12-01', 100, 'Pix', ${id("cf")}, ${id(`lc${n}`)}) returning id`,
        { linhas: 1 },
        `rec${n}`,
      ),
    ),
    ...[2, 3].map((n) =>
      postgres(`Sessao se${n}`, `insert into "Sessao" (owner, paciente, valor, data, status) values (${lit(u.A)}, ${id("pa1")}, 100, '2026-12-01', 'Realizada') returning id`, { linhas: 1 }, `se${n}`),
    ),
    ...[2, 3].map((n) =>
      postgres(
        `RecebimentoSessao ln${n} (rec${n})`,
        `insert into "RecebimentoSessao" (owner, recebimento, sessao, valor_aplicado) values (${lit(u.A)}, ${id(`rec${n}`)}, ${id(`se${n}`)}, 100) returning id`,
        { linhas: 1 },
        `ln${n}`,
      ),
    ),
  ]);

  // -------------------------------------------------------------------------
  // 2. Estrutura
  // -------------------------------------------------------------------------
  const colunasExatas = (tabela, lista) =>
    postgres(
      `${tabela}: exatamente as ${lista.length} colunas combinadas`,
      `select (count(*) = ${lista.length} and count(*) filter (where column_name = any(array[${lista.map(lit).join(", ")}]::text[])) = ${lista.length})::int as n from information_schema.columns where table_schema = 'public' and table_name = ${lit(tabela)}`,
      { n: 1 },
    );

  verificar("estrutura: colunas exatas, tipos e chaves", [
    colunasExatas(T_EMISSOR, [
      "owner", "modo", "emissao_automatica", "liberado", "issuer_code", "issuer_versao", "emissor_ambiente", "cpf_emissor",
      "registro_emissor", "occupation_code", "aceite_em", "aceite_versao", "procuracao_declarada_em", "duas_etapas_conferida_em",
      "emissor_ativo_em", "ativado_em", "bloqueio_codigo", "bloqueio_mensagem", "bloqueio_em", "created_at", "updated_at",
    ]),
    colunasExatas(T_RECIBO, [
      "id", "owner", "recebimento", "paciente", "cpf_pagador", "cpf_beneficiario", "pagador_nome", "pagador_email",
      "pagador_telefone", "valor", "data_pagamento", "descricao", "ambiente", "status", "chave", "pdf_base64", "erro_codigo",
      "erro_mensagem", "erro_reenviavel", "ultimo_erro", "tentativas_envio", "tentativas_cancelamento", "emitido_em",
      "cancelado_em", "motivo_cancelamento", "enviada_email_em", "enviada_whatsapp_em", "copia_profissional_em",
      "tentativas_entrega", "alertada_em", "created_at", "updated_at",
    ]),
    colunasExatas(T_PROC, ["id", "owner", "recibo", "acao", "tentativa", "sucesso", "ambiente", "ocorrido_em"]),
    colunasExatas(T_TOKEN, ["ambiente", "token", "obtido_em", "renovando_ate"]),
    postgres(
      "RecebimentoSessao.recibo_receita_saude existe, bigint, FK para o recibo",
      `select (count(*) = 1 and (select count(*) from pg_constraint where conrelid = ${ref("RecebimentoSessao")} and contype = 'f' and confrelid = ${ref(T_RECIBO)}) = 1)::int as n from information_schema.columns where table_schema = 'public' and table_name = 'RecebimentoSessao' and column_name = 'recibo_receita_saude' and data_type = 'bigint'`,
      { n: 1 },
    ),
    postgres(
      "recibo.id e identity ALWAYS; valor numeric(12,2)",
      `select (count(*) = 2 and count(*) filter (where column_name = 'id' and is_identity = 'YES' and identity_generation = 'ALWAYS') = 1 and count(*) filter (where column_name = 'valor' and numeric_precision = 12 and numeric_scale = 2) = 1)::int as n from information_schema.columns where table_schema = 'public' and table_name = ${lit(T_RECIBO)} and column_name in ('id', 'valor')`,
      { n: 1 },
    ),
    postgres(
      "recibo.recebimento: FK ON DELETE SET NULL",
      `select (count(*) = 1 and bool_and(confdeltype = 'n'))::int as n from pg_constraint where conrelid = ${ref(T_RECIBO)} and contype = 'f' and confrelid = ${ref("Recebimento")}`,
      { n: 1 },
    ),
    postgres(
      "indice unico parcial recibo_ocupa_lugar em (recebimento, paciente)",
      `select count(*)::int as n from pg_indexes where schemaname = 'public' and indexname = 'recibo_ocupa_lugar' and indexdef like 'CREATE UNIQUE INDEX recibo_ocupa_lugar ON public."${T_RECIBO}" USING btree (recebimento, paciente) WHERE %'`,
      { n: 1 },
    ),
  ]);

  verificar("RLS ligada nas 4 tabelas; so policy de select (3); o token sem policy nenhuma", [
    postgres(
      "tabelas com RLS",
      `select count(*)::int as n from pg_class where relrowsecurity and oid = any(array[${TABELAS.map(ref).join(", ")}])`,
      { n: 4 },
    ),
    postgres(
      "policies de select nas 3 tabelas com owner",
      `select count(*)::int as n from pg_policies where schemaname = 'public' and cmd = 'SELECT' and tablename in (${[T_EMISSOR, T_RECIBO, T_PROC].map(lit).join(", ")})`,
      { n: 3 },
    ),
    postgres(
      "policies de escrita nas 4 tabelas",
      `select count(*)::int as n from pg_policies where schemaname = 'public' and cmd <> 'SELECT' and tablename in (${TABELAS.map(lit).join(", ")})`,
      { n: 0 },
    ),
    postgres("policies do token", `select count(*)::int as n from pg_policies where schemaname = 'public' and tablename = ${lit(T_TOKEN)}`, { n: 0 }),
  ]);

  verificar("grants: authenticated so le as 3 tabelas com owner; token e anon sem acesso nenhum", [
    postgres(
      "tabelas: authenticated (select so nas 3) e anon (nada)",
      `select (count(*) = 4
         and bool_and(has_table_privilege('authenticated', c, 'select') = (c <> ${ref(T_TOKEN)}))
         and bool_and(not has_table_privilege('authenticated', c, 'insert, update, delete, truncate, references, trigger'))
         and bool_and(not has_any_column_privilege('authenticated', c, 'insert, update'))
         and bool_and(not has_table_privilege('anon', c, 'select, insert, update, delete, truncate, references, trigger'))
         and bool_and(not has_any_column_privilege('anon', c, 'select, insert, update')))::int as n
       from unnest(array[${TABELAS.map(ref).join(", ")}]) c`,
      { n: 1 },
    ),
    postgres(
      "sequences dos ids: sem acesso para anon e authenticated",
      `select (count(*) = 2 and bool_and(not has_sequence_privilege('anon', s, 'usage, select, update')) and bool_and(not has_sequence_privilege('authenticated', s, 'usage, select, update')))::int as n from unnest(array[${ref(`${T_RECIBO}_id_seq`)}, ${ref(`${T_PROC}_id_seq`)}]) s`,
      { n: 1 },
    ),
  ]);

  const FUNCOES = ["public._recibo_bloqueia_recebimento()", "public._recibo_bloqueia_recebimento_sessao()"];
  verificar("gatilhos: 4 ativos, nos eventos certos, funcoes SECURITY DEFINER sem EXECUTE para anon/authenticated", [
    postgres(
      "funcoes: SECURITY DEFINER, search_path=public, sem EXECUTE para anon e authenticated",
      `select count(*)::int as n from pg_proc p where p.oid = any(array[${FUNCOES.map((f) => `to_regprocedure(${lit(f)})::oid`).join(", ")}]) and p.prosecdef and p.proconfig @> array['search_path=public'] and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')`,
      { n: 2 },
    ),
    postgres(
      "4 gatilhos ativos: BEFORE DELETE / BEFORE UPDATE OF ..., FOR EACH ROW",
      `select count(*)::int as n from pg_trigger t where not t.tgisinternal and t.tgenabled = 'O' and (
         (t.tgname = ${lit(GATILHOS.recDelete)} and pg_get_triggerdef(t.oid) like '%BEFORE DELETE ON public."Recebimento" FOR EACH ROW EXECUTE FUNCTION _recibo_bloqueia_recebimento()')
      or (t.tgname = ${lit(GATILHOS.recUpdate)} and pg_get_triggerdef(t.oid) like '%BEFORE UPDATE OF data_recebimento ON public."Recebimento" FOR EACH ROW EXECUTE FUNCTION _recibo_bloqueia_recebimento()')
      or (t.tgname = ${lit(GATILHOS.linDelete)} and pg_get_triggerdef(t.oid) like '%BEFORE DELETE ON public."RecebimentoSessao" FOR EACH ROW EXECUTE FUNCTION _recibo_bloqueia_recebimento_sessao()')
      or (t.tgname = ${lit(GATILHOS.linUpdate)} and pg_get_triggerdef(t.oid) like '%BEFORE UPDATE OF valor_aplicado, recebimento ON public."RecebimentoSessao" FOR EACH ROW EXECUTE FUNCTION _recibo_bloqueia_recebimento_sessao()'))`,
      { n: 4 },
    ),
    // Ordem dos BEFORE ROW DELETE de "Recebimento": pelo nome, byte a byte. O do recibo
    // tem que ser o primeiro, antes de "..._cobranca_aa_nota_bloqueia_delete" e de
    // "..._cobranca_reabre_delete" (que mexe na Cobranca).
    postgres(
      "Recebimento: o gatilho do recibo e o 1o dos BEFORE ROW DELETE (antes dos de cobranca e NFS-e)",
      `select (count(*) filter (where starts_with(tgname::text, 'Recebimento_aa_recibo')) = 1 and count(*) >= 3 and (array_agg(tgname::text order by tgname::text collate "C"))[1] = ${lit(GATILHOS.recDelete)} and bool_or(tgname::text = 'Recebimento_cobranca_aa_nota_bloqueia_delete') and bool_or(tgname::text = 'Recebimento_cobranca_reabre_delete'))::int as n from pg_trigger where tgrelid = ${ref("Recebimento")} and not tgisinternal and (tgtype & 1) = 1 and (tgtype & 2) = 2 and (tgtype & 8) = 8`,
      { n: 1 },
    ),
  ]);

  // -------------------------------------------------------------------------
  // 3. Emissor: padroes e restricoes (owner ADM livre para os que falham)
  // -------------------------------------------------------------------------
  verificar("Emissor: padroes (exportacao, automatica ligada, nao liberado, ocupacao 255) e restricoes", [
    postgres(
      "insert so com owner: padroes",
      `insert into "${T_EMISSOR}" (owner) values (${lit(u.A)}) returning (modo = 'exportacao' and emissao_automatica and not liberado and issuer_versao = 1 and occupation_code = 255 and emissor_ambiente is null and issuer_code is null and created_at is not null and updated_at is not null)::int as n`,
      { n: 1 },
    ),
    postgres("owner de B", `insert into "${T_EMISSOR}" (owner) values (${lit(u.B)})`, { linhas: 1 }),
    postgres("owner repetido", `insert into "${T_EMISSOR}" (owner) values (${lit(u.A)})`, "23505"),
    postgres("modo invalido", `insert into "${T_EMISSOR}" (owner, modo) values (${lit(u.ADM)}, 'xpto')`, "23514"),
    postgres("emissor_ambiente invalido", `insert into "${T_EMISSOR}" (owner, emissor_ambiente) values (${lit(u.ADM)}, 'xpto')`, "23514"),
    postgres("owner inexistente em auth.users", `insert into "${T_EMISSOR}" (owner) values (${lit(crypto.randomUUID())})`, "23503"),
    postgres("issuer_code de A", `update "${T_EMISSOR}" set issuer_code = ${lit(`ensaio-${sufixo}`)} where owner = ${lit(u.A)}`, { linhas: 1 }),
    postgres("mesmo issuer_code em B", `update "${T_EMISSOR}" set issuer_code = ${lit(`ensaio-${sufixo}`)} where owner = ${lit(u.B)}`, "23505"),
    postgres("issuer_code diferente em B", `update "${T_EMISSOR}" set issuer_code = ${lit(`ensaio-b-${sufixo}`)} where owner = ${lit(u.B)}`, { linhas: 1 }),
  ]);

  // -------------------------------------------------------------------------
  // 4. (a)(b) Indice unico parcial
  // -------------------------------------------------------------------------
  const par = (pac) => ({ rec: id("rec1"), pac: id(pac) });
  verificar(
    "(a)(b) um recibo por (recebimento, paciente): fila repetida falha; erro definitivo libera; erro reenviavel continua ocupando",
    [
      novoRecibo("1o recibo fila", { ...par("pa1"), guardar: "r1" }),
      novoRecibo("2o fila no mesmo par", { ...par("pa1"), espera: "23505" }),
      novoRecibo("fila de OUTRO paciente no mesmo recebimento", { ...par("pa2"), guardar: "r1b" }),
      postgres("1o vira erro definitivo (erro_reenviavel = false)", `update "${T_RECIBO}" set status = 'erro', erro_reenviavel = false where id = ${id("r1")}`, { linhas: 1 }),
      novoRecibo("2o fila agora e aceito", { ...par("pa1"), guardar: "r2" }),
      postgres("2o cancelado", `update "${T_RECIBO}" set status = 'cancelado' where id = ${id("r2")}`, { linhas: 1 }),
      postgres("1o passa a erro reenviavel", `update "${T_RECIBO}" set erro_reenviavel = true where id = ${id("r1")}`, { linhas: 1 }),
      novoRecibo("fila com o 1o em erro reenviavel", { ...par("pa1"), espera: "23505" }),
      postgres("1o cancelado", `update "${T_RECIBO}" set status = 'cancelado' where id = ${id("r1")}`, { linhas: 1 }),
      novoRecibo("outro cancelado no mesmo par (historico nao colide)", { ...par("pa1"), status: "cancelado" }),
      novoRecibo("dois erros definitivos no mesmo par (nao colidem)", { ...par("pa1"), status: "erro" }),
      novoRecibo("segundo erro definitivo", { ...par("pa1"), status: "erro" }),
    ],
    { requer: ["rec1", "pa1", "pa2"] },
  );

  verificar(
    "(a)(b) matriz dos 7 estados: quem ocupa o lugar recusa um 'fila' no mesmo par; erro definitivo e cancelado nao",
    STATUS_MATRIZ.flatMap(([nome, status, reenv, segundo], i) => [
      novoRecibo(`${nome}: primeiro`, { rec: id("rec1"), pac: id(`pm${i}`), status, reenv }),
      novoRecibo(`${nome}: segundo fila`, { rec: id("rec1"), pac: id(`pm${i}`), espera: segundo }),
    ]),
    { requer: ["rec1", ...STATUS_MATRIZ.map((_, i) => `pm${i}`)] },
  );

  verificar("recibo: status, ambiente, paciente e owner invalidos ou nulos", [
    novoRecibo("status invalido", { rec: id("rec3"), pac: id("pa2"), status: "xpto", espera: "23514" }),
    novoRecibo("ambiente invalido", { rec: id("rec3"), pac: id("pa2"), ambiente: "xpto", espera: "23514" }),
    postgres("ambiente nulo", `insert into "${T_RECIBO}" (owner, recebimento, paciente) values (${lit(u.A)}, ${id("rec3")}, ${id("pa2")})`, "23502"),
    postgres("paciente nulo", `insert into "${T_RECIBO}" (owner, recebimento, ambiente) values (${lit(u.A)}, ${id("rec3")}, 'sandbox')`, "23502"),
    postgres("owner nulo", `insert into "${T_RECIBO}" (recebimento, paciente, ambiente) values (${id("rec3")}, ${id("pa2")}, 'sandbox')`, "23502"),
    postgres(
      "padroes: fila, sem erro reenviavel, contadores em 0",
      `insert into "${T_RECIBO}" (owner, recebimento, paciente, ambiente) values (${lit(u.A)}, ${id("rec3")}, ${id("pa2")}, 'sandbox') returning (status = 'fila' and not erro_reenviavel and tentativas_envio = 0 and tentativas_cancelamento = 0 and tentativas_entrega = 0 and created_at is not null and updated_at is not null)::int as n`,
      { n: 1 },
    ),
  ], { requer: ["rec3", "pa2"] });

  // -------------------------------------------------------------------------
  // 5. (c)(d) Gatilhos nas duas tabelas
  // -------------------------------------------------------------------------
  const tentativasBloqueadas = (rotuloStatus) => [
    postgres(`${rotuloStatus}: excluir a linha`, `delete from "RecebimentoSessao" where id = ${id("ln2")}`, "RECIBO"),
    postgres(`${rotuloStatus}: excluir o recebimento`, `delete from "Recebimento" where id = ${id("rec2")}`, "RECIBO"),
    postgres(`${rotuloStatus}: mudar a data do recebimento`, `update "Recebimento" set data_recebimento = '2026-12-02' where id = ${id("rec2")}`, "RECIBO"),
  ];
  verificar(
    "(c)(d) recibo emitido/processando/cancelando trava excluir e mudar o recebimento e a linha (e a data); fila, erro e cancelado liberam",
    [
      novoRecibo("recibo emitido em rec2", { rec: id("rec2"), pac: id("pa1"), status: "emitido", guardar: "x" }),
      postgres("liga a linha ln2 ao recibo", `update "RecebimentoSessao" set recibo_receita_saude = ${id("x")} where id = ${id("ln2")}`, { linhas: 1 }),
      ...tentativasBloqueadas("emitido"),
      postgres("emitido: mudar o valor da linha", `update "RecebimentoSessao" set valor_aplicado = 99 where id = ${id("ln2")}`, "RECIBO"),
      postgres("emitido: mover a linha para outro recebimento", `update "RecebimentoSessao" set recebimento = ${id("rec3")} where id = ${id("ln2")}`, "RECIBO"),
      postgres("emitido: UPDATE sem mudar a data passa", `update "Recebimento" set data_recebimento = data_recebimento where id = ${id("rec2")}`, { linhas: 1 }),
      postgres("emitido: UPDATE sem mudar valor nem recebimento passa", `update "RecebimentoSessao" set valor_aplicado = valor_aplicado, recebimento = recebimento where id = ${id("ln2")}`, { linhas: 1 }),
      postgres("emitido: mudar outra coluna do recebimento passa", `update "Recebimento" set forma_pagamento = 'Dinheiro' where id = ${id("rec2")}`, { linhas: 1 }),
      ...["processando", "cancelando"].flatMap((status) => [
        postgres(`vira ${status}`, `update "${T_RECIBO}" set status = ${lit(status)} where id = ${id("x")}`, { linhas: 1 }),
        ...tentativasBloqueadas(status),
        postgres(`${status}: mudar o valor da linha`, `update "RecebimentoSessao" set valor_aplicado = 99 where id = ${id("ln2")}`, "RECIBO"),
      ]),
      // Valores diferentes a cada vez: um UPDATE que nao muda nada passaria de qualquer jeito.
      ...[
        ["fila", "2026-12-04", 101],
        ["erro", "2026-12-05", 102],
      ].flatMap(([status, data, valor]) => [
        postgres(`vira ${status}`, `update "${T_RECIBO}" set status = ${lit(status)} where id = ${id("x")}`, { linhas: 1 }),
        postgres(`${status}: mudar a data do recebimento passa`, `update "Recebimento" set data_recebimento = ${lit(data)} where id = ${id("rec2")}`, { linhas: 1 }),
        postgres(`${status}: mudar o valor da linha passa`, `update "RecebimentoSessao" set valor_aplicado = ${valor} where id = ${id("ln2")}`, { linhas: 1 }),
      ]),
      postgres("vira cancelado", `update "${T_RECIBO}" set status = 'cancelado' where id = ${id("x")}`, { linhas: 1 }),
      postgres("cancelado: excluir a linha passa", `delete from "RecebimentoSessao" where id = ${id("ln2")}`, { linhas: 1 }),
      postgres("cancelado: excluir o recebimento passa", `delete from "Recebimento" where id = ${id("rec2")}`, { linhas: 1 }),
      postgres("o recibo cancelado fica como historico, sem recebimento", `select (recebimento is null and status = 'cancelado')::int as n from "${T_RECIBO}" where id = ${id("x")}`, { n: 1 }),
    ],
    { requer: ["rec2", "rec3", "ln2", "pa1"] },
  );

  verificar(
    "(c) linha e recebimento sem recibo nao sao afetados",
    [
      postgres("linha sem recibo: mudar o valor", `update "RecebimentoSessao" set valor_aplicado = 50 where id = ${id("ln3")}`, { linhas: 1 }),
      postgres("linha sem recibo: excluir", `delete from "RecebimentoSessao" where id = ${id("ln3")}`, { linhas: 1 }),
      postgres("recebimento sem recibo ativo (so o 'fila' de rec3): mudar a data", `update "Recebimento" set data_recebimento = '2026-12-03' where id = ${id("rec3")}`, { linhas: 1 }),
    ],
    { requer: ["rec3", "ln3"] },
  );

  // -------------------------------------------------------------------------
  // 6. (e) Lancamento de consumo
  // -------------------------------------------------------------------------
  const proc = (rotulo, { acao = "issue", tentativa = 1, ambiente = "sandbox", recibo = id("x"), espera = { linhas: 1 } } = {}) =>
    postgres(
      rotulo,
      `insert into "${T_PROC}" (owner, recibo, acao, tentativa, sucesso, ambiente) values (${lit(u.A)}, ${recibo}, ${lit(acao)}, ${tentativa}, true, ${lit(ambiente)})`,
      espera,
    );
  verificar(
    "(e) consumo: (recibo, acao, tentativa) repetido da 23505; nova tentativa ou outra acao conta",
    [
      proc("issue tentativa 1"),
      proc("issue tentativa 1 repetido (callback repetido)", { espera: "23505" }),
      proc("issue tentativa 1 repetido, outro ambiente (ainda e o mesmo)", { ambiente: "producao", espera: "23505" }),
      proc("issue tentativa 2 (nova tentativa)", { tentativa: 2 }),
      proc("cancel tentativa 1", { acao: "cancel" }),
      proc("acao invalida", { acao: "xpto", espera: "23514" }),
      proc("ambiente invalido", { ambiente: "xpto", espera: "23514" }),
      proc("recibo inexistente", { recibo: "0", espera: "23503" }),
      postgres("recibo nulo", `insert into "${T_PROC}" (owner, acao, tentativa, sucesso, ambiente) values (${lit(u.A)}, 'issue', 1, true, 'sandbox')`, "23502"),
      postgres("tentativa nula", `insert into "${T_PROC}" (owner, recibo, acao, sucesso, ambiente) values (${lit(u.A)}, ${id("x")}, 'issue', true, 'sandbox')`, "23502"),
      postgres("sucesso nulo", `insert into "${T_PROC}" (owner, recibo, acao, tentativa, ambiente) values (${lit(u.A)}, ${id("x")}, 'issue', 3, 'sandbox')`, "23502"),
    ],
    { requer: ["x"] },
  );

  // -------------------------------------------------------------------------
  // 7. (f) RLS e grants por papel
  // -------------------------------------------------------------------------
  verificar(
    "preparacao do RLS: linhas de B e token (postgres)",
    [
      novoRecibo("recibo de B", { owner: u.B, rec: "null", pac: id("pb1"), guardar: "rb" }),
      postgres("consumo de B", `insert into "${T_PROC}" (owner, recibo, acao, tentativa, sucesso, ambiente) values (${lit(u.B)}, ${id("rb")}, 'issue', 1, true, 'sandbox')`, { linhas: 1 }),
      // Sem tocar em token real: se a linha ja existir (migration ja aplicada), so atualiza a data.
      postgres("token (valor ficticio)", `insert into "${T_TOKEN}" (ambiente, token, obtido_em) values ('sandbox', 'ensaio-token-ficticio', now()) on conflict (ambiente) do update set obtido_em = now()`, { linhas: 1 }),
    ],
    { requer: ["pb1"] },
  );

  const soAsProprias = (tabela) => `select (count(*) > 0 and bool_and(owner = auth.uid()))::int as n from "${tabela}"`;
  verificar(
    "(f) cada profissional ve so as proprias linhas (e nao e vazio); o admin ve as de todos",
    [
      ...[T_EMISSOR, T_RECIBO, T_PROC].flatMap((t) => [
        chamar(`A ve so as proprias: ${t}`, "A", soAsProprias(t), { n: 1 }),
        chamar(`B ve so as proprias: ${t}`, "B", soAsProprias(t), { n: 1 }),
        chamar(
          `admin ve as de A e de B: ${t}`,
          "ADM",
          `select (count(*) filter (where owner = ${lit(u.A)}) > 0 and count(*) filter (where owner = ${lit(u.B)}) > 0)::int as n from "${t}"`,
          { n: 1 },
        ),
      ]),
      chamar("A nao ve o recibo de B", "A", `select count(*)::int as n from "${T_RECIBO}" where id = ${id("rb")}`, { n: 0 }),
      chamar("B ve o recibo de B", "B", `select count(*)::int as n from "${T_RECIBO}" where id = ${id("rb")}`, { n: 1 }),
      chamar("A ve o proprio recibo x", "A", `select count(*)::int as n from "${T_RECIBO}" where id = ${id("x")}`, { n: 1 }),
      chamar("B nao ve o recibo x de A", "B", `select count(*)::int as n from "${T_RECIBO}" where id = ${id("x")}`, { n: 0 }),
      postgres("como postgres ha linhas de A e de B (o teste acima nao e vazio)",`select (count(*) filter (where owner = ${lit(u.A)}) > 0 and count(*) filter (where owner = ${lit(u.B)}) > 0)::int as n from "${T_RECIBO}"`, { n: 1 }),
    ],
    { requer: ["rb", "x"] },
  );

  verificar(
    "(f) authenticated nao escreve em nenhuma das 4 tabelas (nem o admin); o token nega ate select",
    [
      chamar("A: insert Emissor", "A", `insert into "${T_EMISSOR}" (owner) values (${lit(u.A)})`, "42501"),
      chamar("A: update Emissor (modo)", "A", `update "${T_EMISSOR}" set modo = 'rebots' where owner = ${lit(u.A)}`, "42501"),
      chamar("A: update Emissor (liberado)", "A", `update "${T_EMISSOR}" set liberado = true where owner = ${lit(u.A)}`, "42501"),
      chamar("A: delete Emissor", "A", `delete from "${T_EMISSOR}" where owner = ${lit(u.A)}`, "42501"),
      chamar("A: insert recibo", "A", `insert into "${T_RECIBO}" (owner, paciente, ambiente) values (${lit(u.A)}, ${id("pa1")}, 'producao')`, "42501"),
      chamar("A: update recibo", "A", `update "${T_RECIBO}" set status = 'emitido' where id = ${id("x")}`, "42501"),
      chamar("A: delete recibo", "A", `delete from "${T_RECIBO}" where id = ${id("x")}`, "42501"),
      chamar("A: insert consumo", "A", `insert into "${T_PROC}" (owner, recibo, acao, tentativa, sucesso, ambiente) values (${lit(u.A)}, ${id("x")}, 'issue', 9, true, 'producao')`, "42501"),
      chamar("A: update consumo", "A", `update "${T_PROC}" set sucesso = false where owner = ${lit(u.A)}`, "42501"),
      chamar("A: delete consumo", "A", `delete from "${T_PROC}" where owner = ${lit(u.A)}`, "42501"),
      chamar("admin: insert Emissor", "ADM", `insert into "${T_EMISSOR}" (owner) values (${lit(u.ADM)})`, "42501"),
      chamar("admin: update Emissor (liberado)", "ADM", `update "${T_EMISSOR}" set liberado = true where owner = ${lit(u.A)}`, "42501"),
      chamar("A: select token", "A", `select count(*)::int as n from "${T_TOKEN}"`, "42501"),
      chamar("admin: select token", "ADM", `select count(*)::int as n from "${T_TOKEN}"`, "42501"),
      chamar("A: insert token", "A", `insert into "${T_TOKEN}" (ambiente, token) values ('producao', 'x')`, "42501"),
      chamar("A: update token", "A", `update "${T_TOKEN}" set token = 'x'`, "42501"),
      postgres("estado de A nao mudou (modo, liberado)", `select (modo = 'exportacao' and not liberado)::int as n from "${T_EMISSOR}" where owner = ${lit(u.A)}`, { n: 1 }),
    ],
    { requer: ["pa1", "x"] },
  );

  verificar(
    "(f) anon nao le nem escreve nas 4 tabelas",
    TABELAS.flatMap((t) => [
      chamar(`anon: select ${t}`, "anon", `select count(*)::int as n from "${t}"`, "42501"),
      chamar(`anon: insert ${t}`, "anon", `insert into "${t}" default values`, "42501"),
    ]),
  );
}

await main();
