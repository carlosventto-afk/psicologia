import test from "node:test";
import assert from "node:assert/strict";
import { criarFakeSupabase } from "./_fake-supabase.mjs";
import { interpretarStatusMessage } from "./erros.js";
import { baixarPdfDaRebots, identificarAmbienteDoToken, tratarCallback } from "./callback.js";

// Dados fictícios (o repositório é público): tokens, CPFs e URLs inventados.
const OWNER = "11111111-1111-4111-8111-111111111111";
const OUTRO_OWNER = "22222222-2222-4222-8222-222222222222";
const ISSUER = "psiagente-teste-1";
const URL_PDF = "https://rebots.example.com/arquivos/recibo-1.pdf";
const CHAVE = "CHAVE-FICTICIA-0001";
const PDF_B64 = Buffer.from("%PDF-1.4 conteudo ficticio").toString("base64");
const AGORA = new Date("2026-12-21T15:30:00.000Z");
const AGORA_ISO = AGORA.toISOString();

const TOKEN_SANDBOX = "token-sandbox-ficticio";
const TOKEN_PRODUCAO = "token-producao-ficticio";
const ENV = { REBOTS_CALLBACK_TOKEN_SANDBOX: TOKEN_SANDBOX, REBOTS_CALLBACK_TOKEN_PRODUCAO: TOKEN_PRODUCAO };

// ------------------------------------------------------------------ fixtures

// Logger de teste: guarda o que seria impresso (e deixa a saída do teste limpa).
function criarLog() {
  const linhas = [];
  const guardar = (...partes) => linhas.push(partes.map(String).join(" "));
  return { linhas, info: guardar, warn: guardar, error: guardar };
}

function recibo(extra = {}) {
  return {
    id: 1,
    owner: OWNER,
    ambiente: "sandbox",
    status: "processando",
    chave: null,
    pdf_base64: null,
    erro_codigo: null,
    erro_mensagem: null,
    erro_reenviavel: false,
    ultimo_erro: null,
    tentativas_envio: 1,
    tentativas_cancelamento: 0,
    emitido_em: null,
    cancelado_em: null,
    motivo_cancelamento: null,
    updated_at: "2026-12-20T10:00:00.000Z",
    ...extra,
  };
}

function emissor(extra = {}) {
  return {
    owner: OWNER,
    issuer_code: ISSUER,
    bloqueio_codigo: null,
    bloqueio_mensagem: null,
    bloqueio_em: null,
    ...extra,
  };
}

function linhaPagamento(id, extra = {}) {
  return { id, recibo_receita_saude: 1, carne_leao_gerado_em: null, ...extra };
}

function mundo({ recibo: r = {}, emissor: e = {}, linhas = [], processamentos = [] } = {}) {
  const tabelas = {
    ReciboReceitaSaude: [recibo(r)],
    ReceitaSaudeEmissor: [emissor(e)],
    ReceitaSaudeProcessamento: processamentos,
    RecebimentoSessao: linhas,
  };
  const fake = criarFakeSupabase(tabelas, {
    unicas: { ReceitaSaudeProcessamento: [["recibo", "acao", "tentativa"]] },
    autoId: { ReceitaSaudeProcessamento: "id" },
  });
  return { fake, tabelas };
}

// Payload no formato da documentação da Rebots v2.1.
function payload(dados = {}) {
  return {
    data: {
      receipt_id: "1",
      issuer_code: ISSUER,
      success: true,
      key: CHAVE,
      file_url: URL_PDF,
      status_message: "Recibo emitido com sucesso",
      original_action: "issue",
      test: true,
      ...dados,
    },
  };
}

const payloadErro = (statusMessage, dados = {}) =>
  payload({ success: false, key: null, file_url: null, status_message: statusMessage, ...dados });

const payloadCancelamento = (dados = {}) =>
  payload({ original_action: "cancel", file_url: null, status_message: "Recibo cancelado", ...dados });

const payloadCancelamentoErro = (statusMessage, dados = {}) =>
  payloadCancelamento({ success: false, key: null, status_message: statusMessage, ...dados });

function pdfOk() {
  const chamadas = [];
  const fn = async (url) => {
    chamadas.push(url);
    return PDF_B64;
  };
  fn.chamadas = chamadas;
  return fn;
}

function pdfQueLanca() {
  const chamadas = [];
  const fn = async (url) => {
    chamadas.push(url);
    throw new Error("download falhou");
  };
  fn.chamadas = chamadas;
  return fn;
}

function rodar(supabase, corpo, { ambiente = "sandbox", baixarPdf = pdfOk(), log = criarLog(), ...resto } = {}) {
  return tratarCallback(supabase, corpo, { ambiente, baixarPdf, agora: AGORA, log, ...resto });
}

// Faz a primeira execução de `op` em `tabela` devolver um erro de banco.
function comFalha(fake, tabela, op, erro = { code: "XX000", message: "falha simulada" }) {
  let falhou = false;
  return {
    ...fake,
    from(nome) {
      const consulta = fake.from(nome);
      if (nome !== tabela) return consulta;
      const original = consulta.executar.bind(consulta);
      consulta.executar = () => {
        if (!falhou && consulta.op === op) {
          falhou = true;
          return { data: null, error: erro };
        }
        return original();
      };
      return consulta;
    },
  };
}

// Simula a corrida: antes do primeiro UPDATE em `tabela`, outro processo muda a tabela.
function comCorridaNoUpdate(fake, tabela, mutar) {
  let jaMudou = false;
  return {
    ...fake,
    from(nome) {
      const consulta = fake.from(nome);
      if (nome !== tabela) return consulta;
      const original = consulta.executar.bind(consulta);
      consulta.executar = () => {
        if (!jaMudou && consulta.op === "update") {
          jaMudou = true;
          mutar();
        }
        return original();
      };
      return consulta;
    },
  };
}

const reciboDe = (tabelas) => tabelas.ReciboReceitaSaude[0];

// ------------------------------------------------------------------ identificarAmbienteDoToken

test("token: o token puro identifica o ambiente", () => {
  assert.equal(identificarAmbienteDoToken(TOKEN_SANDBOX, ENV), "sandbox");
  assert.equal(identificarAmbienteDoToken(TOKEN_PRODUCAO, ENV), "producao");
});

test("token: aceita o prefixo Bearer (em qualquer caixa) e espaços ao redor", () => {
  assert.equal(identificarAmbienteDoToken(`Bearer ${TOKEN_SANDBOX}`, ENV), "sandbox");
  assert.equal(identificarAmbienteDoToken(`bearer ${TOKEN_PRODUCAO}`, ENV), "producao");
  assert.equal(identificarAmbienteDoToken(`  Bearer   ${TOKEN_PRODUCAO}  `, ENV), "producao");
});

test("token: token errado, vazio ou ausente devolve null", () => {
  assert.equal(identificarAmbienteDoToken("outro-token", ENV), null);
  assert.equal(identificarAmbienteDoToken(`Bearer ${TOKEN_SANDBOX}x`, ENV), null);
  assert.equal(identificarAmbienteDoToken(TOKEN_SANDBOX.slice(0, -1), ENV), null);
  assert.equal(identificarAmbienteDoToken("", ENV), null);
  assert.equal(identificarAmbienteDoToken("Bearer ", ENV), null);
  assert.equal(identificarAmbienteDoToken("Bearer", ENV), null);
  assert.equal(identificarAmbienteDoToken(null, ENV), null);
  assert.equal(identificarAmbienteDoToken(undefined, ENV), null);
});

test("token: segredo ausente ou vazio nunca casa (nem com cabeçalho vazio)", () => {
  assert.equal(identificarAmbienteDoToken(TOKEN_SANDBOX, {}), null);
  assert.equal(identificarAmbienteDoToken("", {}), null);
  const vazio = { REBOTS_CALLBACK_TOKEN_SANDBOX: "", REBOTS_CALLBACK_TOKEN_PRODUCAO: "   " };
  assert.equal(identificarAmbienteDoToken("", vazio), null);
  assert.equal(identificarAmbienteDoToken("Bearer ", vazio), null);
  assert.equal(identificarAmbienteDoToken("   ", vazio), null);
});

test("token: só um segredo configurado só reconhece aquele ambiente", () => {
  const soSandbox = { REBOTS_CALLBACK_TOKEN_SANDBOX: TOKEN_SANDBOX };
  assert.equal(identificarAmbienteDoToken(TOKEN_SANDBOX, soSandbox), "sandbox");
  assert.equal(identificarAmbienteDoToken(TOKEN_PRODUCAO, soSandbox), null);
  const soProducao = { REBOTS_CALLBACK_TOKEN_PRODUCAO: TOKEN_PRODUCAO };
  assert.equal(identificarAmbienteDoToken(TOKEN_PRODUCAO, soProducao), "producao");
  assert.equal(identificarAmbienteDoToken(TOKEN_SANDBOX, soProducao), null);
});

test("token: os dois segredos iguais é configuração ambígua e não casa com nenhum", () => {
  const igual = { REBOTS_CALLBACK_TOKEN_SANDBOX: "mesmo-token", REBOTS_CALLBACK_TOKEN_PRODUCAO: "mesmo-token" };
  assert.equal(identificarAmbienteDoToken("mesmo-token", igual), null);
});

test("token: sem env informado, lê process.env", () => {
  const antes = {
    sandbox: process.env.REBOTS_CALLBACK_TOKEN_SANDBOX,
    producao: process.env.REBOTS_CALLBACK_TOKEN_PRODUCAO,
  };
  try {
    process.env.REBOTS_CALLBACK_TOKEN_SANDBOX = TOKEN_SANDBOX;
    delete process.env.REBOTS_CALLBACK_TOKEN_PRODUCAO;
    assert.equal(identificarAmbienteDoToken(`Bearer ${TOKEN_SANDBOX}`), "sandbox");
    assert.equal(identificarAmbienteDoToken(TOKEN_PRODUCAO), null);
  } finally {
    for (const [nome, valor] of [
      ["REBOTS_CALLBACK_TOKEN_SANDBOX", antes.sandbox],
      ["REBOTS_CALLBACK_TOKEN_PRODUCAO", antes.producao],
    ]) {
      if (valor === undefined) delete process.env[nome];
      else process.env[nome] = valor;
    }
  }
});

// ------------------------------------------------------------------ emissão com sucesso

test("emissão com sucesso: baixa o PDF, grava emitido, chave, PDF e consumo", async () => {
  const { fake, tabelas } = mundo({
    recibo: { erro_codigo: "31", erro_mensagem: "antigo", erro_reenviavel: true },
    linhas: [linhaPagamento(10)],
  });
  const baixarPdf = pdfOk();
  const log = criarLog();

  const r = await rodar(fake, payload(), { baixarPdf, log });

  assert.deepEqual(r, { status: 200, resultado: "aplicado", reciboId: 1, acao: "issue", sucesso: true });
  assert.deepEqual(baixarPdf.chamadas, [URL_PDF]);
  const salvo = reciboDe(tabelas);
  assert.equal(salvo.status, "emitido");
  assert.equal(salvo.chave, CHAVE);
  assert.equal(salvo.pdf_base64, PDF_B64);
  assert.equal(salvo.emitido_em, AGORA_ISO);
  assert.equal(salvo.updated_at, AGORA_ISO);
  assert.equal(salvo.erro_codigo, null);
  assert.equal(salvo.erro_mensagem, null);
  assert.equal(salvo.erro_reenviavel, false);
  assert.deepEqual(tabelas.ReceitaSaudeProcessamento, [
    {
      id: 1,
      owner: OWNER,
      recibo: 1,
      acao: "issue",
      tentativa: 1,
      sucesso: true,
      ambiente: "sandbox",
      ocorrido_em: AGORA_ISO,
    },
  ]);
  // Nunca registra o conteúdo do PDF.
  assert.ok(log.linhas.every((l) => !l.includes(PDF_B64)));
});

test("emissão com sucesso: no sandbox NÃO marca carne_leao_gerado_em", async () => {
  const { fake, tabelas } = mundo({ linhas: [linhaPagamento(10), linhaPagamento(11)] });

  const r = await rodar(fake, payload());

  assert.equal(r.resultado, "aplicado");
  assert.ok(tabelas.RecebimentoSessao.every((l) => l.carne_leao_gerado_em === null));
  assert.ok(fake.operacoes.every((o) => o.tabela !== "RecebimentoSessao"));
});

test("emissão com sucesso: em produção marca carne_leao_gerado_em só nas linhas do recibo ainda nulas", async () => {
  const jaGerado = "2026-12-01T10:00:00.000Z";
  const { fake, tabelas } = mundo({
    recibo: { ambiente: "producao" },
    linhas: [
      linhaPagamento(10),
      linhaPagamento(11, { carne_leao_gerado_em: jaGerado }),
      linhaPagamento(12, { recibo_receita_saude: 2 }),
      linhaPagamento(13, { recibo_receita_saude: null }),
    ],
  });

  const r = await rodar(fake, payload(), { ambiente: "producao" });

  assert.equal(r.resultado, "aplicado");
  const porId = Object.fromEntries(tabelas.RecebimentoSessao.map((l) => [l.id, l.carne_leao_gerado_em]));
  assert.equal(porId[10], AGORA_ISO);
  assert.equal(porId[11], jaGerado);
  assert.equal(porId[12], null);
  assert.equal(porId[13], null);
  assert.equal(reciboDe(tabelas).status, "emitido");
  assert.equal(tabelas.ReceitaSaudeProcessamento[0].ambiente, "producao");
});

test("R15: sucesso de emissão chegando com o recibo de volta na fila também é aplicado", async () => {
  const { fake, tabelas } = mundo({ recibo: { status: "fila", tentativas_envio: 3 } });

  const r = await rodar(fake, payload());

  assert.deepEqual(r, { status: 200, resultado: "aplicado", reciboId: 1, acao: "issue", sucesso: true });
  assert.equal(reciboDe(tabelas).status, "emitido");
  assert.equal(tabelas.ReceitaSaudeProcessamento[0].tentativa, 3);
});

test("emissão com sucesso sem key grava chave nula", async () => {
  const { fake, tabelas } = mundo();

  const r = await rodar(fake, payload({ key: null }));

  assert.equal(r.resultado, "aplicado");
  assert.equal(reciboDe(tabelas).chave, null);
});

// ------------------------------------------------------------------ idempotência

test("Review Focus 1: o mesmo payload duas vezes -> segunda é duplicado e há UM lançamento de consumo", async () => {
  const { fake, tabelas } = mundo({ recibo: { ambiente: "producao" }, linhas: [linhaPagamento(10)] });
  const baixarPdf = pdfOk();

  const primeira = await rodar(fake, payload(), { ambiente: "producao", baixarPdf });
  const aposPrimeira = structuredClone(tabelas);
  const operacoesAntes = fake.operacoes.length;
  const segunda = await rodar(fake, payload(), { ambiente: "producao", baixarPdf });

  assert.equal(primeira.resultado, "aplicado");
  assert.deepEqual(segunda, { status: 200, resultado: "duplicado", reciboId: 1, acao: "issue", sucesso: true });
  assert.equal(tabelas.ReceitaSaudeProcessamento.length, 1);
  assert.deepEqual(tabelas, aposPrimeira);
  assert.equal(fake.operacoes.length, operacoesAntes, "a repetição não escreve nada");
  assert.equal(baixarPdf.chamadas.length, 1, "a repetição não baixa o PDF de novo");
});

test("violação de unicidade (23505) no lançamento NÃO é duplicata: a transição ainda é concluída", async () => {
  // Retentativa depois de uma queda: o lançamento já existe, mas o recibo ainda está processando.
  const { fake, tabelas } = mundo({
    linhas: [linhaPagamento(10)],
    processamentos: [
      { id: 1, owner: OWNER, recibo: 1, acao: "issue", tentativa: 1, sucesso: true, ambiente: "sandbox" },
    ],
  });

  const r = await rodar(fake, payload());

  assert.deepEqual(r, { status: 200, resultado: "aplicado", reciboId: 1, acao: "issue", sucesso: true });
  assert.equal(reciboDe(tabelas).status, "emitido");
  assert.equal(tabelas.ReceitaSaudeProcessamento.length, 1);
});

test("violação de unicidade (23505) em produção ainda marca o carnê-leão", async () => {
  const { fake, tabelas } = mundo({
    recibo: { ambiente: "producao" },
    linhas: [linhaPagamento(10)],
    processamentos: [
      { id: 1, owner: OWNER, recibo: 1, acao: "issue", tentativa: 1, sucesso: true, ambiente: "producao" },
    ],
  });

  const r = await rodar(fake, payload(), { ambiente: "producao" });

  assert.equal(r.resultado, "aplicado");
  assert.equal(tabelas.RecebimentoSessao[0].carne_leao_gerado_em, AGORA_ISO);
});

test("nova tentativa (outro número de tentativa) gera outro lançamento", async () => {
  const { fake, tabelas } = mundo({
    recibo: { status: "processando", tentativas_envio: 2 },
    processamentos: [
      { id: 1, owner: OWNER, recibo: 1, acao: "issue", tentativa: 1, sucesso: false, ambiente: "sandbox" },
    ],
  });

  const r = await rodar(fake, payload());

  assert.equal(r.resultado, "aplicado");
  assert.deepEqual(
    tabelas.ReceitaSaudeProcessamento.map((p) => [p.tentativa, p.sucesso]),
    [
      [1, false],
      [2, true],
    ],
  );
});

for (const status of ["emitido", "erro", "cancelando", "cancelado"]) {
  test(`emissão para recibo já em "${status}" é duplicado, sem baixar nem gravar nada`, async () => {
    const { fake, tabelas } = mundo({ recibo: { status } });
    const antes = structuredClone(tabelas);
    const baixarPdf = pdfOk();

    const r = await rodar(fake, payload(), { baixarPdf });

    assert.deepEqual(r, { status: 200, resultado: "duplicado", reciboId: 1, acao: "issue", sucesso: true });
    assert.deepEqual(tabelas, antes);
    assert.equal(fake.operacoes.length, 0);
    assert.equal(baixarPdf.chamadas.length, 0);
  });
}

// ------------------------------------------------------------------ falha no download do PDF

test("baixarPdf que lança: 500, recibo continua processando, sem lançamento e sem nenhuma escrita", async () => {
  const { fake, tabelas } = mundo({ recibo: { ambiente: "producao" }, linhas: [linhaPagamento(10)] });
  const antes = structuredClone(tabelas);
  const baixarPdf = pdfQueLanca();

  const r = await rodar(fake, payload(), { ambiente: "producao", baixarPdf });

  assert.deepEqual(r, { status: 500, resultado: "falhou", reciboId: 1, acao: "issue", sucesso: true });
  assert.equal(baixarPdf.chamadas.length, 1);
  assert.deepEqual(tabelas, antes);
  assert.equal(reciboDe(tabelas).status, "processando");
  assert.equal(tabelas.ReceitaSaudeProcessamento.length, 0);
  assert.equal(fake.operacoes.length, 0);
});

test("sucesso sem file_url: 500 e nada gravado (nem o lançamento)", async () => {
  for (const sem of [null, undefined, "", "   ", 123]) {
    const { fake, tabelas } = mundo();
    const antes = structuredClone(tabelas);
    const baixarPdf = pdfOk();

    const r = await rodar(fake, payload({ file_url: sem }), { baixarPdf });

    assert.equal(r.status, 500);
    assert.equal(r.resultado, "falhou");
    assert.equal(baixarPdf.chamadas.length, 0);
    assert.deepEqual(tabelas, antes);
    assert.equal(fake.operacoes.length, 0);
  }
});

test("baixarPdf que devolve vazio: 500 e nada gravado", async () => {
  const { fake, tabelas } = mundo();
  const antes = structuredClone(tabelas);

  const r = await rodar(fake, payload(), { baixarPdf: async () => "" });

  assert.equal(r.status, 500);
  assert.deepEqual(tabelas, antes);
});

test("o log de uma falha de download não imprime o conteúdo do PDF", async () => {
  const { fake } = mundo();
  const log = criarLog();

  await rodar(fake, payload(), { baixarPdf: pdfQueLanca(), log });

  assert.ok(log.linhas.length > 0);
  assert.ok(log.linhas.every((l) => !l.includes(PDF_B64)));
});

// ------------------------------------------------------------------ erros de banco

test("erro de banco ao ler o recibo: 500 (nunca tratado como recibo desconhecido)", async () => {
  const { fake, tabelas } = mundo();
  const antes = structuredClone(tabelas);

  const r = await rodar(comFalha(fake, "ReciboReceitaSaude", "select"), payload());

  assert.equal(r.status, 500);
  assert.equal(r.resultado, "falhou");
  assert.deepEqual(tabelas, antes);
});

test("erro de banco ao ler o emissor: 500", async () => {
  const { fake } = mundo();

  const r = await rodar(comFalha(fake, "ReceitaSaudeEmissor", "select"), payload());

  assert.equal(r.status, 500);
  assert.equal(r.resultado, "falhou");
});

test("erro de banco ao gravar o lançamento (diferente de 23505): 500 e o recibo continua processando", async () => {
  const { fake, tabelas } = mundo();

  const r = await rodar(comFalha(fake, "ReceitaSaudeProcessamento", "insert"), payload());

  assert.equal(r.status, 500);
  assert.equal(r.resultado, "falhou");
  assert.equal(reciboDe(tabelas).status, "processando");
  assert.equal(tabelas.ReceitaSaudeProcessamento.length, 0);
});

test("erro de banco ao marcar o carnê-leão: 500 e o recibo continua processando", async () => {
  const { fake, tabelas } = mundo({ recibo: { ambiente: "producao" }, linhas: [linhaPagamento(10)] });

  const r = await rodar(comFalha(fake, "RecebimentoSessao", "update"), payload(), { ambiente: "producao" });

  assert.equal(r.status, 500);
  assert.equal(reciboDe(tabelas).status, "processando");
  assert.equal(tabelas.RecebimentoSessao[0].carne_leao_gerado_em, null);
});

test("erro de banco ao gravar o bloqueio do emissor: 500 e o recibo continua processando", async () => {
  const { fake, tabelas } = mundo();

  const r = await rodar(
    comFalha(fake, "ReceitaSaudeEmissor", "update"),
    payloadErro("ISSUE_ERROR_31: Procuração não encontrada"),
  );

  assert.equal(r.status, 500);
  assert.equal(reciboDe(tabelas).status, "processando");
  assert.equal(tabelas.ReceitaSaudeEmissor[0].bloqueio_codigo, null);
});

test("erro de banco na transição: 500 (o lançamento já gravado não impede a retentativa)", async () => {
  const { fake, tabelas } = mundo();
  const supabase = comFalha(fake, "ReciboReceitaSaude", "update");

  const r = await rodar(supabase, payload());

  assert.equal(r.status, 500);
  assert.equal(r.resultado, "falhou");
  assert.equal(reciboDe(tabelas).status, "processando");

  // A Rebots repete o callback: agora tudo funciona e conta um lançamento só.
  const novamente = await rodar(supabase, payload());
  assert.equal(novamente.resultado, "aplicado");
  assert.equal(reciboDe(tabelas).status, "emitido");
  assert.equal(tabelas.ReceitaSaudeProcessamento.length, 1);
});

test("transição que não casa ninguém: relê o recibo; já no estado alvo é duplicado", async () => {
  const { fake, tabelas } = mundo();
  // Outro callback idêntico ganha a corrida entre a leitura e a transição.
  const supabase = comCorridaNoUpdate(fake, "ReciboReceitaSaude", () => {
    Object.assign(reciboDe(tabelas), { status: "emitido", chave: CHAVE, pdf_base64: PDF_B64 });
  });

  const r = await rodar(supabase, payload());

  assert.deepEqual(r, { status: 200, resultado: "duplicado", reciboId: 1, acao: "issue", sucesso: true });
  assert.equal(reciboDe(tabelas).status, "emitido");
});

test("transição que não casa ninguém: recibo em outro estado é ignorado e nada é sobrescrito", async () => {
  const { fake, tabelas } = mundo({ recibo: { ambiente: "producao" } });
  const supabase = comCorridaNoUpdate(fake, "ReciboReceitaSaude", () => {
    reciboDe(tabelas).status = "erro";
  });

  const r = await rodar(supabase, payload(), { ambiente: "producao" });

  assert.equal(r.status, 200);
  assert.equal(r.resultado, "ignorado");
  assert.equal(reciboDe(tabelas).status, "erro");
  assert.equal(reciboDe(tabelas).pdf_base64, null);
});

// ------------------------------------------------------------------ emissão com erro

test("ISSUE_ERROR_31: recibo vai a erro reenviável e o emissor fica bloqueado", async () => {
  const mensagemDaRebots = "ISSUE_ERROR_31: Procuração não encontrada ou expirada";
  const esperado = interpretarStatusMessage(mensagemDaRebots);
  const { fake, tabelas } = mundo();
  const baixarPdf = pdfOk();

  const r = await rodar(fake, payloadErro(mensagemDaRebots), { baixarPdf });

  assert.deepEqual(r, { status: 200, resultado: "aplicado", reciboId: 1, acao: "issue", sucesso: false });
  assert.equal(baixarPdf.chamadas.length, 0, "erro não baixa PDF");
  const salvo = reciboDe(tabelas);
  assert.equal(salvo.status, "erro");
  assert.equal(salvo.erro_codigo, "31");
  assert.equal(salvo.erro_mensagem, esperado.mensagem);
  assert.equal(salvo.erro_reenviavel, true);
  assert.equal(salvo.pdf_base64, null);
  assert.equal(salvo.updated_at, AGORA_ISO);
  const bloqueado = tabelas.ReceitaSaudeEmissor[0];
  assert.equal(bloqueado.bloqueio_codigo, "31");
  assert.equal(bloqueado.bloqueio_mensagem, esperado.mensagem);
  assert.equal(bloqueado.bloqueio_em, AGORA_ISO);
  assert.equal(tabelas.ReceitaSaudeProcessamento.length, 1);
  assert.equal(tabelas.ReceitaSaudeProcessamento[0].sucesso, false);
  assert.equal(tabelas.ReceitaSaudeProcessamento[0].acao, "issue");
});

test("ISSUE_ERROR_31 não bloqueia o emissor de outro profissional", async () => {
  const { fake, tabelas } = mundo();
  tabelas.ReceitaSaudeEmissor.push(emissor({ owner: OUTRO_OWNER, issuer_code: "psiagente-teste-2" }));

  await rodar(fake, payloadErro("ISSUE_ERROR_31: Procuração não encontrada"));

  assert.equal(tabelas.ReceitaSaudeEmissor[0].bloqueio_codigo, "31");
  assert.equal(tabelas.ReceitaSaudeEmissor[1].bloqueio_codigo, null);
});

test("ISSUE_ERROR_50: recibo vai a erro definitivo e o emissor NÃO é bloqueado", async () => {
  const mensagemDaRebots = "ISSUE_ERROR_50: CPF do pagador inválido";
  const { fake, tabelas } = mundo();

  const r = await rodar(fake, payloadErro(mensagemDaRebots));

  assert.equal(r.resultado, "aplicado");
  const salvo = reciboDe(tabelas);
  assert.equal(salvo.status, "erro");
  assert.equal(salvo.erro_codigo, "50");
  assert.equal(salvo.erro_mensagem, interpretarStatusMessage(mensagemDaRebots).mensagem);
  assert.equal(salvo.erro_reenviavel, false);
  assert.equal(tabelas.ReceitaSaudeEmissor[0].bloqueio_codigo, null);
  assert.equal(tabelas.ReceitaSaudeEmissor[0].bloqueio_em, null);
  assert.equal(tabelas.ReceitaSaudeProcessamento[0].sucesso, false);
});

test("erro de escopo plataforma (ISSUE_ERROR_30) não bloqueia o emissor", async () => {
  const { fake, tabelas } = mundo();

  const r = await rodar(fake, payloadErro("ISSUE_ERROR_30: Certificado expirado"));

  assert.equal(r.resultado, "aplicado");
  assert.equal(reciboDe(tabelas).erro_codigo, "30");
  assert.equal(tabelas.ReceitaSaudeEmissor[0].bloqueio_codigo, null);
});

test("erro sem código conhecido vira erro definitivo com o texto da Rebots", async () => {
  const { fake, tabelas } = mundo();

  const r = await rodar(fake, payloadErro("Algo inesperado aconteceu"));

  assert.equal(r.resultado, "aplicado");
  const salvo = reciboDe(tabelas);
  assert.equal(salvo.status, "erro");
  assert.equal(salvo.erro_codigo, null);
  assert.equal(salvo.erro_reenviavel, false);
  assert.match(salvo.erro_mensagem, /Algo inesperado aconteceu/);
});

test("erro de emissão chegando com o recibo na fila (R15) também é aplicado", async () => {
  const { fake, tabelas } = mundo({ recibo: { status: "fila" } });

  const r = await rodar(fake, payloadErro("ISSUE_ERROR_50: CPF do pagador inválido"));

  assert.equal(r.resultado, "aplicado");
  assert.equal(reciboDe(tabelas).status, "erro");
});

test("o mesmo erro de emissão duas vezes: segundo é duplicado, um lançamento só e bloqueio gravado uma vez", async () => {
  const { fake, tabelas } = mundo();

  const primeira = await rodar(fake, payloadErro("ISSUE_ERROR_31: Procuração não encontrada"));
  const aposPrimeira = structuredClone(tabelas);
  const segunda = await rodar(
    fake,
    payloadErro("ISSUE_ERROR_31: Procuração não encontrada"),
    { agora: new Date("2026-12-22T00:00:00.000Z") },
  );

  assert.equal(primeira.resultado, "aplicado");
  assert.equal(segunda.resultado, "duplicado");
  assert.deepEqual(tabelas, aposPrimeira);
});

// ------------------------------------------------------------------ cancelamento

test("cancelamento com sucesso: cancelando vira cancelado, com lançamento da tentativa de cancelamento", async () => {
  const { fake, tabelas } = mundo({
    recibo: {
      status: "cancelando",
      tentativas_envio: 2,
      tentativas_cancelamento: 3,
      motivo_cancelamento: "Pagamento estornado",
      ultimo_erro: "falha antiga de cancelamento",
    },
  });
  const baixarPdf = pdfOk();

  const r = await rodar(fake, payloadCancelamento(), { baixarPdf });

  assert.deepEqual(r, { status: 200, resultado: "aplicado", reciboId: 1, acao: "cancel", sucesso: true });
  assert.equal(baixarPdf.chamadas.length, 0, "cancelamento não baixa PDF");
  const salvo = reciboDe(tabelas);
  assert.equal(salvo.status, "cancelado");
  assert.equal(salvo.cancelado_em, AGORA_ISO);
  assert.equal(salvo.updated_at, AGORA_ISO);
  assert.equal(salvo.ultimo_erro, null);
  assert.equal(salvo.motivo_cancelamento, "Pagamento estornado", "o motivo do cancelamento é mantido");
  assert.deepEqual(
    tabelas.ReceitaSaudeProcessamento.map((p) => [p.acao, p.tentativa, p.sucesso, p.ambiente]),
    [["cancel", 3, true, "sandbox"]],
  );
});

test("cancelamento com sucesso em produção NÃO mexe no carnê-leão", async () => {
  const { fake, tabelas } = mundo({
    recibo: { ambiente: "producao", status: "cancelando", tentativas_cancelamento: 1 },
    linhas: [linhaPagamento(10)],
  });

  const r = await rodar(fake, payloadCancelamento(), { ambiente: "producao" });

  assert.equal(r.resultado, "aplicado");
  assert.equal(tabelas.RecebimentoSessao[0].carne_leao_gerado_em, null);
});

test("falha de cancelamento (ISSUE_ERROR_60): volta a emitido com ultimo_erro e limpa o motivo", async () => {
  const mensagemDaRebots = "ISSUE_ERROR_60: Prazo de cancelamento expirado";
  const { fake, tabelas } = mundo({
    recibo: {
      status: "cancelando",
      chave: CHAVE,
      pdf_base64: PDF_B64,
      tentativas_cancelamento: 1,
      motivo_cancelamento: "Pagamento estornado",
    },
  });

  const r = await rodar(fake, payloadCancelamentoErro(mensagemDaRebots));

  assert.deepEqual(r, { status: 200, resultado: "aplicado", reciboId: 1, acao: "cancel", sucesso: false });
  const salvo = reciboDe(tabelas);
  assert.equal(salvo.status, "emitido");
  assert.equal(salvo.ultimo_erro, interpretarStatusMessage(mensagemDaRebots).mensagem);
  assert.equal(salvo.motivo_cancelamento, null);
  assert.equal(salvo.cancelado_em, null);
  assert.equal(salvo.chave, CHAVE, "o recibo emitido segue com a chave e o PDF");
  assert.equal(salvo.pdf_base64, PDF_B64);
  assert.equal(salvo.updated_at, AGORA_ISO);
  assert.deepEqual(
    tabelas.ReceitaSaudeProcessamento.map((p) => [p.acao, p.tentativa, p.sucesso]),
    [["cancel", 1, false]],
  );
  assert.equal(tabelas.ReceitaSaudeEmissor[0].bloqueio_codigo, null);
});

test("falha de cancelamento sem código conhecido: ultimo_erro fala em cancelar, não em emitir", async () => {
  const { fake, tabelas } = mundo({ recibo: { status: "cancelando", tentativas_cancelamento: 1 } });

  const r = await rodar(fake, payloadCancelamentoErro("Recibo não encontrado na Receita"));

  assert.equal(r.resultado, "aplicado");
  const salvo = reciboDe(tabelas);
  assert.equal(salvo.status, "emitido");
  assert.match(salvo.ultimo_erro, /cancelar/);
  assert.match(salvo.ultimo_erro, /Recibo não encontrado na Receita/);
  assert.doesNotMatch(salvo.ultimo_erro, /emitir o recibo/);
});

test("o mesmo cancelamento duas vezes: segunda é duplicado e há um lançamento só", async () => {
  const { fake, tabelas } = mundo({ recibo: { status: "cancelando", tentativas_cancelamento: 1 } });

  const primeira = await rodar(fake, payloadCancelamento());
  const aposPrimeira = structuredClone(tabelas);
  const segunda = await rodar(fake, payloadCancelamento());

  assert.equal(primeira.resultado, "aplicado");
  assert.deepEqual(segunda, { status: 200, resultado: "duplicado", reciboId: 1, acao: "cancel", sucesso: true });
  assert.deepEqual(tabelas, aposPrimeira);
  assert.equal(tabelas.ReceitaSaudeProcessamento.length, 1);
});

for (const status of ["processando", "fila", "emitido", "erro"]) {
  test(`cancelamento fora de ordem (recibo "${status}"): 200 ignorado, sem lançamento e sem corromper nada`, async () => {
    const { fake, tabelas } = mundo({ recibo: { status } });
    const antes = structuredClone(tabelas);

    const sucesso = await rodar(fake, payloadCancelamento());
    const falha = await rodar(fake, payloadCancelamentoErro("ISSUE_ERROR_60: Prazo de cancelamento expirado"));

    assert.deepEqual(sucesso, { status: 200, resultado: "ignorado", reciboId: 1, acao: "cancel", sucesso: true });
    assert.equal(falha.status, 200);
    assert.equal(falha.resultado, "ignorado");
    assert.deepEqual(tabelas, antes);
    assert.equal(fake.operacoes.length, 0);
    assert.equal(tabelas.ReceitaSaudeProcessamento.length, 0);
  });
}

test("falha de cancelamento repetida depois de o recibo voltar a emitido é ignorada (fora de ordem)", async () => {
  const { fake, tabelas } = mundo({ recibo: { status: "cancelando", tentativas_cancelamento: 1 } });

  const primeira = await rodar(fake, payloadCancelamentoErro("ISSUE_ERROR_60: Prazo de cancelamento expirado"));
  const aposPrimeira = structuredClone(tabelas);
  const segunda = await rodar(fake, payloadCancelamentoErro("ISSUE_ERROR_60: Prazo de cancelamento expirado"));

  assert.equal(primeira.resultado, "aplicado");
  assert.equal(segunda.status, 200);
  assert.equal(segunda.resultado, "ignorado");
  assert.deepEqual(tabelas, aposPrimeira);
});

test("cancelamento para recibo já cancelado é duplicado, sem escrever", async () => {
  const { fake, tabelas } = mundo({ recibo: { status: "cancelado", cancelado_em: "2026-12-20T09:00:00.000Z" } });
  const antes = structuredClone(tabelas);

  const r = await rodar(fake, payloadCancelamento());

  assert.deepEqual(r, { status: 200, resultado: "duplicado", reciboId: 1, acao: "cancel", sucesso: true });
  assert.deepEqual(tabelas, antes);
  assert.equal(fake.operacoes.length, 0);
});

// ------------------------------------------------------------------ callbacks que não se aplicam

test("receipt_id inexistente: 200 ignorado, sem escrever", async () => {
  const { fake, tabelas } = mundo();
  const antes = structuredClone(tabelas);
  const baixarPdf = pdfOk();

  const r = await rodar(fake, payload({ receipt_id: "999" }), { baixarPdf });

  assert.deepEqual(r, { status: 200, resultado: "ignorado" });
  assert.deepEqual(tabelas, antes);
  assert.equal(fake.operacoes.length, 0);
  assert.equal(baixarPdf.chamadas.length, 0);
});

test("receipt_id que não é um número inteiro positivo: 200 ignorado", async () => {
  for (const ruim of ["abc", "", "  ", "1.5", "-1", "0", "1e3", "12abc", null, undefined, {}, [], 1.5, "99999999999999999999"]) {
    const { fake, tabelas } = mundo();
    const antes = structuredClone(tabelas);

    const r = await rodar(fake, payload({ receipt_id: ruim }));

    assert.deepEqual(r, { status: 200, resultado: "ignorado" }, `receipt_id=${JSON.stringify(ruim)}`);
    assert.deepEqual(tabelas, antes);
    assert.equal(fake.operacoes.length, 0);
  }
});

test("receipt_id numérico (número JSON) também é aceito", async () => {
  const { fake, tabelas } = mundo();

  const r = await rodar(fake, payload({ receipt_id: 1 }));

  assert.equal(r.resultado, "aplicado");
  assert.equal(reciboDe(tabelas).status, "emitido");
});

test("issuer_code que não confere com o emissor do recibo: 200 ignorado, sem escrever", async () => {
  const { fake, tabelas } = mundo();
  const antes = structuredClone(tabelas);
  const baixarPdf = pdfOk();

  const r = await rodar(fake, payload({ issuer_code: "psiagente-de-outro" }), { baixarPdf });

  assert.deepEqual(r, { status: 200, resultado: "ignorado" });
  assert.deepEqual(tabelas, antes);
  assert.equal(fake.operacoes.length, 0);
  assert.equal(baixarPdf.chamadas.length, 0);
});

test("issuer_code ausente ou emissor sem issuer_code: 200 ignorado", async () => {
  for (const [dados, extraEmissor] of [
    [{ issuer_code: undefined }, {}],
    [{ issuer_code: null }, {}],
    [{ issuer_code: null }, { issuer_code: null }],
    [{ issuer_code: "" }, { issuer_code: "" }],
  ]) {
    const { fake, tabelas } = mundo({ emissor: extraEmissor });
    const antes = structuredClone(tabelas);

    const r = await rodar(fake, payload(dados));

    assert.equal(r.resultado, "ignorado");
    assert.deepEqual(tabelas, antes);
  }
});

test("recibo sem emissor cadastrado: 200 ignorado", async () => {
  const { fake, tabelas } = mundo();
  tabelas.ReceitaSaudeEmissor.length = 0;

  const r = await rodar(fake, payload());

  assert.deepEqual(r, { status: 200, resultado: "ignorado" });
  assert.equal(reciboDe(tabelas).status, "processando");
});

test("ambiente do token diferente do ambiente do recibo: 200 ignorado, sem escrever", async () => {
  const { fake, tabelas } = mundo({ recibo: { ambiente: "producao" }, linhas: [linhaPagamento(10)] });
  const antes = structuredClone(tabelas);
  const baixarPdf = pdfOk();

  const r = await rodar(fake, payload(), { ambiente: "sandbox", baixarPdf });

  assert.deepEqual(r, { status: 200, resultado: "ignorado" });
  assert.deepEqual(tabelas, antes);
  assert.equal(fake.operacoes.length, 0);
  assert.equal(baixarPdf.chamadas.length, 0);
});

test("o inverso (token de produção, recibo de sandbox) também é ignorado", async () => {
  const { fake, tabelas } = mundo({ recibo: { ambiente: "sandbox" } });
  const antes = structuredClone(tabelas);

  const r = await rodar(fake, payload(), { ambiente: "producao" });

  assert.equal(r.resultado, "ignorado");
  assert.deepEqual(tabelas, antes);
});

test("payload malformado: 200 ignorado, sem escrever", async () => {
  const { fake, tabelas } = mundo();
  const antes = structuredClone(tabelas);
  const malformados = [
    undefined,
    null,
    {},
    { data: null },
    { data: "texto" },
    payload({ original_action: "reissue" }),
    payload({ original_action: undefined }),
    payload({ success: "true" }),
    payload({ success: undefined }),
  ];

  for (const corpo of malformados) {
    const r = await rodar(fake, corpo);
    assert.deepEqual(r, { status: 200, resultado: "ignorado" }, JSON.stringify(corpo));
  }

  assert.deepEqual(tabelas, antes);
  assert.equal(fake.operacoes.length, 0);
});

// ------------------------------------------------------------------ baixarPdfDaRebots

const respostaPdf = (conteudo = "%PDF-1.7 corpo ficticio", init = { status: 200 }) => new Response(conteudo, init);

test("baixarPdfDaRebots: devolve o PDF em base64 e usa timeout de 15 s", async () => {
  const chamadas = [];
  const fetchImpl = async (url, opcoes) => {
    chamadas.push({ url, opcoes });
    return respostaPdf();
  };

  const base64 = await baixarPdfDaRebots(URL_PDF, { fetchImpl });

  assert.equal(base64, Buffer.from("%PDF-1.7 corpo ficticio").toString("base64"));
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].url, URL_PDF);
  assert.ok(chamadas[0].opcoes.signal instanceof AbortSignal);
  assert.equal(chamadas[0].opcoes.signal.aborted, false);
});

test("baixarPdfDaRebots: resposta que não é ok lança", async () => {
  for (const status of [403, 404, 500]) {
    const fetchImpl = async () => respostaPdf("%PDF-1.7 corpo", { status });
    await assert.rejects(() => baixarPdfDaRebots(URL_PDF, { fetchImpl }), /HTTP/, `status ${status}`);
  }
});

test("baixarPdfDaRebots: conteúdo que não começa com %PDF lança", async () => {
  for (const conteudo of ["<html>erro</html>", "", " %PDF-1.7", "PDF-1.7", "%PD"]) {
    const fetchImpl = async () => respostaPdf(conteudo);
    await assert.rejects(() => baixarPdfDaRebots(URL_PDF, { fetchImpl }), /PDF/, JSON.stringify(conteudo));
  }
});

test("baixarPdfDaRebots: falha de rede ou timeout do fetch propaga o erro", async () => {
  const fetchImpl = async () => {
    throw new Error("rede caiu");
  };
  await assert.rejects(() => baixarPdfDaRebots(URL_PDF, { fetchImpl }), /rede caiu/);
});

test("baixarPdfDaRebots: URL inválida ou que não é http(s) lança sem chamar o fetch", async () => {
  let chamou = false;
  const fetchImpl = async () => {
    chamou = true;
    return respostaPdf();
  };
  for (const url of ["não é url", "file:///etc/passwd", "ftp://rebots.example.com/a.pdf", "", null, undefined]) {
    await assert.rejects(() => baixarPdfDaRebots(url, { fetchImpl }), /URL/, String(url));
  }
  assert.equal(chamou, false);
});
