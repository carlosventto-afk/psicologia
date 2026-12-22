import test from "node:test";
import assert from "node:assert/strict";
import { consumoDosMeses } from "./consumo.js";
import { PRECO_PROCESSAMENTO_CENTAVOS, TERMO_VERSAO } from "./constantes.js";
import { validarRecibo } from "./validacao.js";
import {
  PRECO_TEXTO,
  avisoDoArquivoCarneLeao,
  contarNaFila,
  emitirTodosDisponivel,
  estadoDoAcompanhamento,
  linkDaPendencia,
  montarConsumo,
  pendenciaParaTela,
  rotuloDoMes,
} from "./tela-acompanhamento.js";

// Tudo fictício: CPFs de exemplo com dígitos válidos, nomes inventados, datas de 2027.
const CPF_A = "52998224725";
const CPF_B = "11144477735";

const emissor = (extra = {}) => ({
  liberado: true,
  modo: "rebots",
  emissao_automatica: false,
  issuer_code: "psi_abcdef123456_v1",
  emissor_ativo_em: "2027-01-02T13:00:00Z",
  emissor_ambiente: "producao",
  aceite_em: "2027-01-01T12:00:00Z",
  aceite_versao: TERMO_VERSAO,
  bloqueio_codigo: null,
  bloqueio_mensagem: null,
  ...extra,
});
const estadoDe = (extra = {}, ambienteApi = "producao") =>
  estadoDoAcompanhamento({ temCarneLeao: true, emissor: emissor(extra), ambienteApi });

// ---------------------------------------------------------------- acesso e faixas

test("plano sem Carnê-Leão, sem liberação ou em modo exportação: manda para a configuração", () => {
  assert.equal(estadoDoAcompanhamento({ temCarneLeao: false, emissor: emissor(), ambienteApi: "producao" }).acesso, "configurar");
  assert.equal(estadoDoAcompanhamento({ temCarneLeao: true, emissor: null, ambienteApi: "producao" }).acesso, "configurar");
  assert.equal(estadoDoAcompanhamento({ temCarneLeao: true, emissor: emissor({ liberado: false }), ambienteApi: "producao" }).acesso, "configurar");
  assert.equal(estadoDoAcompanhamento({ temCarneLeao: true, emissor: emissor({ modo: "exportacao" }), ambienteApi: "producao" }).acesso, "configurar");
  assert.equal(estadoDoAcompanhamento().acesso, "configurar");
});

test("modo Rebots liberado: a tela abre, com ambiente, chave automática e emissor pronto", () => {
  const e = estadoDe();
  assert.equal(e.acesso, "ok");
  assert.equal(e.ambienteAtual, "producao");
  assert.equal(e.sandbox, false);
  assert.equal(e.configurado, true);
  assert.equal(e.emissaoAutomatica, false);
  assert.equal(e.emissorPronto, true);
  assert.equal(e.bloqueio, null);
});

test("ambiente sandbox mostra a faixa; REBOTS_API_URL ausente marca a integração como não configurada", () => {
  const sandbox = estadoDe({ emissor_ambiente: "sandbox" }, "sandbox");
  assert.equal(sandbox.sandbox, true);
  assert.equal(sandbox.emissorPronto, true);
  const semApi = estadoDe({}, null);
  assert.equal(semApi.configurado, false);
  assert.equal(semApi.sandbox, false);
  assert.equal(semApi.emissorPronto, false);
});

test("emissor ativado em outro ambiente ou nunca ativado não está pronto", () => {
  assert.equal(estadoDe({ emissor_ambiente: "sandbox" }, "producao").emissorPronto, false);
  assert.equal(estadoDe({ emissor_ativo_em: null }).emissorPronto, false);
});

test("bloqueio do emissor mostra a mensagem em português e a data, nunca dado cru", () => {
  const e = estadoDe({
    bloqueio_codigo: "31",
    bloqueio_mensagem: "A procuração para a PsiAgente não foi concedida ou já expirou.",
    bloqueio_em: "2027-02-01T02:50:00Z",
    issuer_code: "psi_abcdef123456_v1",
  });
  assert.equal(e.emissorPronto, false);
  assert.deepEqual(e.bloqueio, {
    mensagem: "A procuração para a PsiAgente não foi concedida ou já expirou.",
    desde: "31/01/2027",
  });
  assert.match(estadoDe({ bloqueio_codigo: "31" }).bloqueio.mensagem, /A Receita recusou a emissão/);
  assert.equal(JSON.stringify(e).includes("psi_abcdef123456_v1"), false);
});

// ---------------------------------------------------------------- Emitir todos

// ---------------------------------------------------------------- aviso da tela do Carnê-Leão

test("aviso do Carnê-Leão: 'emitidos automaticamente' só com o emissor ativo em PRODUÇÃO e sem bloqueio", () => {
  assert.equal(avisoDoArquivoCarneLeao({ emissor: emissor(), ambienteApi: "producao" }), "automatico");
});

test("aviso do Carnê-Leão: no sandbox o recibo não tem validade fiscal, então o arquivo segue sendo a declaração real ('teste', nunca 'automatico')", () => {
  assert.equal(
    avisoDoArquivoCarneLeao({ emissor: emissor({ emissor_ambiente: "sandbox" }), ambienteApi: "sandbox" }),
    "teste",
  );
  // Ativado só no sandbox e a API já em produção: o emissor não está ativo aqui, continua "inativo".
  assert.equal(avisoDoArquivoCarneLeao({ emissor: emissor({ emissor_ambiente: "sandbox" }), ambienteApi: "producao" }), "inativo");
});

test("aviso do Carnê-Leão: modo Rebots mas o emissor não está ativo (nunca ativado, desativado, outro ambiente, bloqueado, sem ambiente da API) é 'inativo'", () => {
  const inativos = [
    [emissor({ issuer_code: null, emissor_ativo_em: null, emissor_ambiente: null }), "producao"],
    [emissor({ emissor_ativo_em: null }), "producao"],
    [emissor({ emissor_ambiente: "sandbox" }), "producao"],
    [emissor({ bloqueio_codigo: "31", bloqueio_mensagem: "Faça a procuração no e-CAC." }), "producao"],
    [emissor(), null],
    [emissor(), undefined],
  ];
  for (const [e, ambienteApi] of inativos) {
    assert.equal(avisoDoArquivoCarneLeao({ emissor: e, ambienteApi }), "inativo", JSON.stringify({ e, ambienteApi }));
  }
});

test("aviso do Carnê-Leão: fora do modo Rebots (exportação, sem emissor, sem entrada) não há aviso", () => {
  assert.equal(avisoDoArquivoCarneLeao({ emissor: emissor({ modo: "exportacao" }), ambienteApi: "producao" }), null);
  assert.equal(avisoDoArquivoCarneLeao({ emissor: null, ambienteApi: "producao" }), null);
  assert.equal(avisoDoArquivoCarneLeao(), null);
});

test("Emitir todos: só com a chave automática desligada, emissor pronto e algo a emitir", () => {
  assert.deepEqual(emitirTodosDisponivel({ estado: estadoDe(), elegiveis: 2, naFila: 1 }), { visivel: true, aguardando: 3 });
  assert.equal(emitirTodosDisponivel({ estado: estadoDe(), elegiveis: 0, naFila: 1 }).visivel, true);
  assert.equal(emitirTodosDisponivel({ estado: estadoDe(), elegiveis: 1, naFila: 0 }).visivel, true);
  // nada a emitir
  assert.equal(emitirTodosDisponivel({ estado: estadoDe(), elegiveis: 0, naFila: 0 }).visivel, false);
  // chave ligada: os recibos nascem sozinhos
  assert.equal(emitirTodosDisponivel({ estado: estadoDe({ emissao_automatica: true }), elegiveis: 3, naFila: 0 }).visivel, false);
  // emissor bloqueado, inativo ou sem acesso: a ação recusaria
  assert.equal(emitirTodosDisponivel({ estado: estadoDe({ bloqueio_codigo: "31" }), elegiveis: 3 }).visivel, false);
  assert.equal(emitirTodosDisponivel({ estado: estadoDe({ emissor_ativo_em: null }), elegiveis: 3 }).visivel, false);
  assert.equal(emitirTodosDisponivel({ estado: { acesso: "configurar" }, elegiveis: 3 }).visivel, false);
  assert.equal(emitirTodosDisponivel({ estado: undefined }).visivel, false);
});

test("contarNaFila conta só a fila do ambiente atual", () => {
  const l = [
    { status: "fila", sandbox: false },
    { status: "fila", sandbox: true },
    { status: "emitido", sandbox: false },
    { status: "fila", sandbox: false },
  ];
  assert.equal(contarNaFila(l, "producao"), 2);
  assert.equal(contarNaFila(l, "sandbox"), 1);
  assert.equal(contarNaFila(l, null), 0);
  assert.equal(contarNaFila(undefined, "producao"), 0);
});

// ---------------------------------------------------------------- pendências

test("pendência de CPF do emissor leva a Meus Dados", () => {
  const p = pendenciaParaTela({
    recebimentoId: null,
    pacienteId: null,
    pacienteNome: null,
    pagadorNome: null,
    valor: null,
    dataPagamento: null,
    motivo: "CPF do emissor ausente ou inválido",
  });
  assert.equal(p.chave, "emissor");
  assert.equal(p.titulo, "Cadastro do emissor");
  assert.equal(p.detalhe, null);
  assert.deepEqual(p.link, { href: "/configuracoes/conta", rotulo: "Corrigir em Meus Dados" });
});

test("os links acompanham as mensagens reais da validação local (se o texto mudar, este teste acusa)", () => {
  const valido = {
    cpfPagador: CPF_A,
    cpfBeneficiario: CPF_B,
    valor: 100,
    dataPagamento: "2027-01-10",
    descricao: "Atendimento psicologico",
  };
  const ctx = { cpfEmissor: "39053344705", hoje: "2027-01-12" };
  const motivoDe = (mudanca) => {
    const r = validarRecibo({ ...valido, ...mudanca }, ctx);
    assert.equal(r.ok, false);
    return r.motivo;
  };

  const pagador = motivoDe({ cpfPagador: "123" });
  assert.deepEqual(linkDaPendencia({ motivo: pagador, pacienteId: 7 }), {
    href: "/pacientes/7",
    rotulo: "Abrir o paciente e corrigir o responsável financeiro",
  });
  const beneficiario = motivoDe({ cpfBeneficiario: "123" });
  assert.deepEqual(linkDaPendencia({ motivo: beneficiario, pacienteId: 7 }), {
    href: "/pacientes/7/editar",
    rotulo: "Corrigir o cadastro do paciente",
  });
  const igualAoEmissor = motivoDe({ cpfPagador: ctx.cpfEmissor });
  assert.equal(linkDaPendencia({ motivo: igualAoEmissor, pacienteId: 7 })?.href, "/pacientes/7");

  // valor, data e prazo não se corrigem no cadastro: sem link
  for (const mudanca of [{ valor: 0 }, { dataPagamento: "2027-02-20" }, { dataPagamento: "2025-01-10" }, { descricao: "x".repeat(300) }]) {
    assert.equal(linkDaPendencia({ motivo: motivoDe(mudanca), pacienteId: 7 }), null);
  }
  // sem paciente identificado não há para onde ir (exceto o CPF do emissor)
  assert.equal(linkDaPendencia({ motivo: pagador, pacienteId: null }), null);
  assert.equal(linkDaPendencia({ motivo: "CPF do emissor ausente ou inválido", pacienteId: null })?.href, "/configuracoes/conta");
});

test("pendência de pagamento traz paciente, pagador, valor, data e o motivo", () => {
  const p = pendenciaParaTela({
    recebimentoId: 500,
    pacienteId: 7,
    pacienteNome: "Paciente Exemplo",
    pagadorNome: "Maria Exemplo",
    valor: 150,
    dataPagamento: "2027-01-10",
    motivo: "CPF do pagador inválido: confira o cadastro do responsável.",
  });
  assert.equal(p.chave, "500:7");
  assert.equal(p.titulo, "Paciente Exemplo");
  assert.equal(p.detalhe, "Pagador: Maria Exemplo · R$ 150,00 · pago em 10/01/2027");
  assert.equal(p.motivo, "CPF do pagador inválido: confira o cadastro do responsável.");
  assert.equal(p.link.href, "/pacientes/7");
});

test("pendência sem nome de paciente nem motivo não lança", () => {
  const p = pendenciaParaTela({ recebimentoId: 1, pacienteId: 2, pacienteNome: null, pagadorNome: null, valor: null, dataPagamento: null });
  assert.equal(p.titulo, "Paciente sem nome");
  assert.equal(p.detalhe, null);
  assert.match(p.motivo, /recusado/);
});

// ---------------------------------------------------------------- consumo

const lanc = (acao, sucesso, ambiente, ocorrido_em) => ({ acao, sucesso, ambiente, ocorrido_em });

test("preço: um único texto, com o valor da constante e sem franquia, excedente ou pacote", () => {
  assert.equal(PRECO_PROCESSAMENTO_CENTAVOS, 31);
  assert.equal(PRECO_TEXTO, "R$ 0,31 por emissão ou cancelamento");
  assert.doesNotMatch(PRECO_TEXTO, /franquia|inclus|exceden|pacote/i);
});

test("rótulo do mês em português", () => {
  assert.equal(rotuloDoMes("2026-12"), "dezembro de 2026");
  assert.equal(rotuloDoMes("2027-03"), "março de 2027");
  assert.equal(rotuloDoMes("2027-13"), "2027-13");
  assert.equal(rotuloDoMes(undefined), "");
});

test("cartão do mês: processamentos, valor a R$ 0,31 cada, composição e os com erro à parte", () => {
  const meses = consumoDosMeses(
    [
      lanc("issue", true, "producao", "2027-02-10T15:00:00Z"),
      lanc("issue", true, "producao", "2027-02-11T15:00:00Z"),
      lanc("cancel", true, "producao", "2027-02-12T15:00:00Z"),
      lanc("issue", false, "producao", "2027-02-13T15:00:00Z"),
      lanc("issue", true, "producao", "2027-01-05T15:00:00Z"),
    ],
    "2027-02",
  );
  const { atual, anteriores } = montarConsumo(meses, "2027-02");
  assert.equal(atual.rotulo, "fevereiro de 2027");
  assert.equal(atual.processamentos, 4);
  assert.equal(atual.valor, "R$ 1,24");
  assert.equal(atual.composicao, "2 emissões · 1 cancelamento");
  assert.equal(atual.falhas, 1);
  assert.equal(anteriores.length, 1);
  assert.equal(anteriores[0].rotulo, "janeiro de 2027");
  assert.equal(anteriores[0].processamentos, 1);
  assert.equal(anteriores[0].valor, "R$ 0,31");
  assert.equal(anteriores[0].composicao, "1 emissão · 0 cancelamentos");
  assert.equal(anteriores[0].falhas, 0);
});

test("R21: lançamento de sandbox não entra nos totais nem cria mês na lista", () => {
  const meses = consumoDosMeses(
    [
      lanc("issue", true, "sandbox", "2027-02-10T15:00:00Z"),
      lanc("cancel", true, "sandbox", "2027-02-11T15:00:00Z"),
      lanc("issue", false, "sandbox", "2027-02-12T15:00:00Z"),
      lanc("issue", true, "sandbox", "2026-11-12T15:00:00Z"),
      lanc("issue", true, "producao", "2027-02-14T15:00:00Z"),
    ],
    "2027-02",
  );
  assert.deepEqual(
    meses.map((m) => m.mes),
    ["2027-02"],
  );
  const { atual, anteriores } = montarConsumo(meses, "2027-02");
  assert.equal(atual.processamentos, 1);
  assert.equal(atual.valor, "R$ 0,31");
  assert.equal(atual.falhas, 0);
  assert.deepEqual(anteriores, []);
});

test("mês atual sem lançamento aparece zerado; só sandbox nele também fica zerado", () => {
  const soSandbox = [lanc("issue", true, "sandbox", "2027-02-10T15:00:00Z")];
  const { atual, anteriores } = montarConsumo(consumoDosMeses(soSandbox, "2027-02"), "2027-02");
  assert.equal(atual.processamentos, 0);
  assert.equal(atual.valor, "R$ 0,00");
  assert.equal(atual.composicao, "0 emissões · 0 cancelamentos");
  assert.deepEqual(anteriores, []);
  // lista vazia ou ausente
  assert.equal(montarConsumo([], "2027-02").atual.processamentos, 0);
  assert.equal(montarConsumo(undefined, "2027-02").atual.valor, "R$ 0,00");
});

test("meses anteriores do mais novo para o mais antigo; virada de mês em Brasília", () => {
  const meses = consumoDosMeses(
    [
      lanc("issue", true, "producao", "2026-11-20T15:00:00Z"),
      lanc("issue", true, "producao", "2027-01-20T15:00:00Z"),
      // 23h50 de 31/01 em Brasília ainda é janeiro, apesar de 1º de fevereiro em UTC
      lanc("issue", true, "producao", "2027-02-01T02:50:00Z"),
      lanc("issue", true, "producao", "2027-02-01T03:10:00Z"),
    ],
    "2027-02",
  );
  const { atual, anteriores } = montarConsumo(meses, "2027-02");
  assert.equal(atual.processamentos, 1);
  assert.deepEqual(
    anteriores.map((m) => [m.rotulo, m.processamentos]),
    [
      ["janeiro de 2027", 2],
      ["novembro de 2026", 1],
    ],
  );
});

test("o texto do consumo nunca fala de franquia, excedente ou pacote", () => {
  const meses = consumoDosMeses([lanc("issue", true, "producao", "2027-02-10T15:00:00Z")], "2027-02");
  assert.doesNotMatch(JSON.stringify(montarConsumo(meses, "2027-02")), /franquia|inclus|exceden|pacote/i);
});
