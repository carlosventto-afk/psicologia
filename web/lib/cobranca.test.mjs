import { test } from "node:test";
import assert from "node:assert/strict";
import {
  saldoSessao,
  sessaoElegivel,
  totalCobranca,
  tipoDocumentoDoPaciente,
  intervaloDoMes,
  agruparPendenciasPorPaciente,
  escolherResponsavel,
  mensagemErroCobranca,
  sessaoRealizada,
  sessoesMarcadasPorPadrao,
  totalSelecionado,
  pacientesParaEnviar,
  mesAnterior,
  mesDoParametro,
  valorMes,
  rotuloMes,
  hojeSaoPaulo,
  textoDeCobranca,
  mesFiltroValido,
  cobrancaNoMes,
  mesEfetivo,
  sessaoNoMes,
  intervaloDaCompetencia,
  rotuloCompetencia,
  resumoCompetencia,
  textoBloqueioCobranca,
  mensagemBloqueioOu,
  primeiraCobrancaAberta,
  mensagemSessaoEmCobranca,
  gruposPorResponsavel,
  pacientePrincipal,
  planoDeCobrancasDoMes,
  documentoDaCobranca,
  documentoDoRecebimento,
} from "./cobranca.js";

test("textoBloqueioCobranca remove o prefixo ou devolve null", () => {
  assert.equal(textoBloqueioCobranca({ message: "COBRANCA: na cobrança #3." }), "Na cobrança #3.");
  assert.equal(textoBloqueioCobranca({ message: "duplicate key" }), null);
  assert.equal(textoBloqueioCobranca(null), null);
});

test("mensagemBloqueioOu usa o bloqueio ou a mensagem generica", () => {
  assert.equal(mensagemBloqueioOu({ message: "COBRANCA: x" }, "generica"), "X");
  assert.equal(mensagemBloqueioOu({ message: "boom" }, "generica"), "generica");
});

test("primeiraCobrancaAberta so considera vinculo ativo em cobranca aberta", () => {
  assert.equal(primeiraCobrancaAberta(null), null);
  assert.equal(primeiraCobrancaAberta([]), null);
  assert.equal(primeiraCobrancaAberta([{ ativa: false, Cobranca: { id: 1, situacao: "aberta" } }]), null);
  assert.equal(primeiraCobrancaAberta([{ ativa: true, Cobranca: { id: 2, situacao: "recebida" } }]), null);
  assert.equal(primeiraCobrancaAberta([{ ativa: true, Cobranca: null }]), null);
  assert.equal(
    primeiraCobrancaAberta([
      { ativa: true, Cobranca: { id: 2, situacao: "cancelada" } },
      { ativa: true, Cobranca: { id: 7, situacao: "aberta" } },
      { ativa: true, Cobranca: { id: 9, situacao: "aberta" } },
    ]),
    7
  );
  assert.equal(primeiraCobrancaAberta([{ ativa: true, Cobranca: [{ id: 4, situacao: "aberta" }] }]), 4);
});

test("mensagemSessaoEmCobranca cita a cobranca", () => {
  assert.equal(mensagemSessaoEmCobranca(5), "A sessão está na cobrança #5 (aberta). Receba pela cobrança.");
});

test("saldoSessao desconta pagamento parcial", () => {
  assert.equal(saldoSessao({ valor: 150, RecebimentoSessao: [{ valor_aplicado: 50 }] }), 100);
});

test("saldoSessao sem recebimentos e com valor nulo", () => {
  assert.equal(saldoSessao({ valor: 150 }), 150);
  assert.equal(saldoSessao({ valor: null }), 0);
  assert.equal(saldoSessao({ valor: "150.50", RecebimentoSessao: [{ valor_aplicado: "0.50" }] }), 150);
});

test("saldoSessao nunca fica negativo e evita erro de ponto flutuante", () => {
  assert.equal(saldoSessao({ valor: 100, RecebimentoSessao: [{ valor_aplicado: 120 }] }), 0);
  assert.equal(saldoSessao({ valor: 0.3, RecebimentoSessao: [{ valor_aplicado: 0.1 }] }), 0.2);
});

test("sessaoElegivel: sessao normal com saldo", () => {
  assert.equal(sessaoElegivel({ status: "Realizada", valor: 150 }), true);
  assert.equal(sessaoElegivel({ status: null, valor: 150 }), true);
});

test("sessaoElegivel: Cancelada e inelegivel", () => {
  assert.equal(sessaoElegivel({ status: "Cancelada", valor: 150 }), false);
});

test("sessaoElegivel: 'cancelada' em minusculas (agente WhatsApp) e inelegivel", () => {
  assert.equal(sessaoElegivel({ status: "cancelada", valor: 150 }), false);
});

test("sessaoElegivel: saldo zero e inelegivel", () => {
  assert.equal(
    sessaoElegivel({ status: "Realizada", valor: 150, RecebimentoSessao: [{ valor_aplicado: 150 }] }),
    false
  );
});

test("sessaoElegivel: em cobranca ativa e inelegivel", () => {
  assert.equal(sessaoElegivel({ status: "Realizada", valor: 150, emCobrancaAtiva: true }), false);
});

test("totalCobranca soma os saldos", () => {
  assert.equal(
    totalCobranca([
      { valor: 150, RecebimentoSessao: [{ valor_aplicado: 50 }] },
      { valor: 100 },
      { valor: 0.1 },
      { valor: 0.2 },
    ]),
    200.3
  );
  assert.equal(totalCobranca([]), 0);
});

test("tipoDocumentoDoPaciente", () => {
  assert.equal(tipoDocumentoDoPaciente("Receita Saúde"), "recibo");
  assert.equal(tipoDocumentoDoPaciente("recibo"), "recibo");
  assert.equal(tipoDocumentoDoPaciente("nota_fiscal"), "nota_fiscal");
  assert.equal(tipoDocumentoDoPaciente("Nota Fiscal"), "nota_fiscal");
  assert.equal(tipoDocumentoDoPaciente(null), "nenhum");
  assert.equal(tipoDocumentoDoPaciente(""), "nenhum");
  assert.equal(tipoDocumentoDoPaciente("Nenhum"), "nenhum");
  assert.equal(tipoDocumentoDoPaciente("qualquer coisa"), "nenhum");
});

test("intervaloDoMes", () => {
  assert.deepEqual(intervaloDoMes(2026, 2), { inicio: "2026-02-01", fim: "2026-03-01" });
  assert.deepEqual(intervaloDoMes(2026, 12), { inicio: "2026-12-01", fim: "2027-01-01" });
  assert.deepEqual(intervaloDoMes(2026, 1), { inicio: "2026-01-01", fim: "2026-02-01" });
});

test("intervaloDoMes aceita strings", () => {
  assert.deepEqual(intervaloDoMes("2026", "12"), { inicio: "2026-12-01", fim: "2027-01-01" });
});

test("agruparPendenciasPorPaciente agrupa, soma saldo e ignora inelegiveis", () => {
  const joao = { id: 1, nome: "Joao", documento: "recibo" };
  const ana = { id: 2, nome: "Ana", documento: null };
  const sessoes = [
    { id: 10, valor: 100, paciente: joao, RecebimentoSessao: [{ valor_aplicado: 40 }] },
    { id: 11, valor: 100, paciente: joao },
    { id: 12, valor: 100, paciente: joao, status: "Cancelada" },
    { id: 13, valor: 100, paciente: joao, emCobrancaAtiva: true },
    { id: 14, valor: 80, paciente: ana },
    { id: 15, valor: 50, paciente: ana, RecebimentoSessao: [{ valor_aplicado: 50 }] },
  ];
  const r = agruparPendenciasPorPaciente(sessoes);
  assert.equal(r.length, 2);
  assert.equal(r[0].paciente.nome, "Ana");
  assert.equal(r[0].qtdSessoes, 1);
  assert.equal(r[0].total, 80);
  assert.equal(r[0].tipoDocumentoPadrao, "nenhum");
  assert.equal(r[1].qtdSessoes, 2);
  assert.equal(r[1].total, 160);
  assert.equal(r[1].tipoDocumentoPadrao, "recibo");
  assert.deepEqual(r[1].sessaoIds, [10, 11]);
});

test("escolherResponsavel: nenhum, unico e varios", () => {
  assert.ok(escolherResponsavel([], null).error);
  assert.deepEqual(escolherResponsavel([{ id: 5 }], null), { id: 5 });
  assert.deepEqual(escolherResponsavel([{ id: 5 }], 99), { id: 5 });
  assert.ok(escolherResponsavel([{ id: 5 }, { id: 6 }], null).error);
  assert.ok(escolherResponsavel([{ id: 5 }, { id: 6 }], 7).error);
  assert.deepEqual(escolherResponsavel([{ id: 5 }, { id: 6 }], "6"), { id: 6 });
});

test("mensagemErroCobranca traduz erros", () => {
  assert.equal(mensagemErroCobranca({ message: "COBRANCA: cobrança não encontrada." }), "Cobrança não encontrada.");
  assert.equal(
    mensagemErroCobranca({ code: "23505", message: "duplicate key" }),
    "Algumas dessas sessões já foram incluídas em outra cobrança."
  );
  assert.match(mensagemErroCobranca({ message: "boom" }), /Não foi possível/);
  assert.match(mensagemErroCobranca(null), /Não foi possível/);
});

test("sessaoRealizada e marcadas por padrao", () => {
  assert.equal(sessaoRealizada({ status: "Realizada" }), true);
  assert.equal(sessaoRealizada({ status: "realizada" }), true);
  assert.equal(sessaoRealizada({ status: "Marcada", Realizado: true }), true);
  assert.equal(sessaoRealizada({ status: "Marcada" }), false);
  assert.deepEqual(
    sessoesMarcadasPorPadrao([{ id: 1, realizada: true }, { id: 2, realizada: false }, { id: 3, realizada: true }]),
    [1, 3]
  );
});

test("agrupar expoe detalhe das sessoes", () => {
  const r = agruparPendenciasPorPaciente([
    { id: 1, status: "Realizada", valor: 80, data: "2026-10-01", horario: "10:00", paciente: { id: 1, nome: "Ana" } },
    { id: 2, status: null, valor: 80, data: "2026-10-08", horario: "10:00", paciente: { id: 1, nome: "Ana" } },
  ]);
  assert.equal(r[0].sessoes[0].realizada, true);
  assert.equal(r[0].sessoes[1].realizada, false);
  assert.equal(r[0].sessoes[1].status, "Marcada");
  assert.equal(r[0].sessoes[0].saldo, 80);
});

test("totalSelecionado soma so as marcadas", () => {
  const ss = [{ id: 1, saldo: 80.1 }, { id: 2, saldo: 0.2 }, { id: 3, saldo: 50 }];
  assert.equal(totalSelecionado(ss, [1, 2]), 80.3);
  assert.equal(totalSelecionado(ss, []), 0);
  assert.equal(totalSelecionado(null, null), 0);
});

test("pacientesParaEnviar exclui marcados sem sessoes", () => {
  assert.deepEqual(pacientesParaEnviar([1, 2, 3], { 1: [10], 2: [], 3: [5, 6] }), [1, 3]);
  assert.deepEqual(pacientesParaEnviar([4], {}), []);
});

test("mes: anterior, validacao do parametro, valor e rotulo", () => {
  assert.deepEqual(mesAnterior(new Date("2026-11-07T15:00:00Z")), { ano: 2026, mes: 10 });
  assert.deepEqual(mesAnterior(new Date("2026-01-15T12:00:00Z")), { ano: 2025, mes: 12 });
  const hoje = new Date("2026-11-07T15:00:00Z");
  assert.deepEqual(mesDoParametro("2026-03", hoje), { ano: 2026, mes: 3 });
  for (const ruim of ["2026-13", "2026-00", "2026-3", "abc", "", null, undefined, "2026-03-01", "1999-05", ["2026-03"]]) {
    assert.deepEqual(mesDoParametro(ruim, hoje), { ano: 2026, mes: 10 }, String(ruim));
  }
  assert.equal(valorMes({ ano: 2026, mes: 3 }), "2026-03");
  assert.equal(rotuloMes({ ano: 2026, mes: 3 }), "Março/2026");
});

test("mesAnterior usa America/Sao_Paulo", () => {
  assert.deepEqual(mesAnterior(new Date("2026-12-01T01:00:00Z")), { ano: 2026, mes: 10 });
  assert.deepEqual(mesAnterior(new Date("2026-01-15T12:00:00Z")), { ano: 2025, mes: 12 });
});

test("hojeSaoPaulo usa America/Sao_Paulo", () => {
  assert.equal(hojeSaoPaulo(new Date("2026-12-01T01:00:00Z")), "2026-11-30");
  assert.equal(hojeSaoPaulo(new Date("2026-12-01T12:00:00Z")), "2026-12-01");
});

test("mesFiltroValido: aceita YYYY-MM e ignora o resto", () => {
  assert.equal(mesFiltroValido("2026-11"), "2026-11");
  for (const ruim of ["2026-13", "2026-00", "2026-1", "26-11", "2026-11-01", "", undefined, null, ["2026-11"], "1999-12"]) {
    assert.equal(mesFiltroValido(ruim), null);
  }
});

test("cobrancaNoMes: periodo_referencia no mes", () => {
  assert.equal(cobrancaNoMes({ periodo_referencia: "2026-10-01" }, "2026-10", ["2026-11-05"]), true);
  assert.equal(cobrancaNoMes({ periodo_referencia: "2026-10-01" }, "2026-11", ["2026-11-05"]), false);
});

test("cobrancaNoMes: sem periodo, usa a data das sessoes", () => {
  assert.equal(cobrancaNoMes({ periodo_referencia: null }, "2026-11", ["2026-10-31", "2026-11-05"]), true);
});

test("cobrancaNoMes: sem periodo e nenhuma sessao no mes", () => {
  assert.equal(cobrancaNoMes({ periodo_referencia: null }, "2026-11", ["2026-10-31", "2026-12-01"]), false);
  assert.equal(cobrancaNoMes({ periodo_referencia: null }, "2026-11", []), false);
  assert.equal(cobrancaNoMes({ periodo_referencia: null }, "2026-11", undefined), false);
});

test("cobrancaNoMes: limites do mes", () => {
  assert.equal(cobrancaNoMes({ periodo_referencia: null }, "2026-11", ["2026-11-01"]), true);
  assert.equal(cobrancaNoMes({ periodo_referencia: null }, "2026-11", ["2026-11-30"]), true);
  assert.equal(cobrancaNoMes({ periodo_referencia: null }, "2026-02", ["2026-03-01"]), false);
});

test("gruposPorResponsavel: so grupos com 2+ pacientes do mesmo responsavel", () => {
  const itens = [
    { pacienteId: 1, responsavelId: 10 },
    { pacienteId: 2, responsavelId: 10 },
    { pacienteId: 3, responsavelId: 11 },
    { pacienteId: 4, responsavelId: null },
    { pacienteId: 5, responsavelId: 12 },
    { pacienteId: 6, responsavelId: "12" },
    { pacienteId: 6, responsavelId: 12 },
  ];
  assert.deepEqual(gruposPorResponsavel(itens), [
    { responsavelId: 10, pacienteIds: [1, 2] },
    { responsavelId: 12, pacienteIds: [5, 6] },
  ]);
  assert.deepEqual(gruposPorResponsavel([{ pacienteId: 1, responsavelId: 10 }]), []);
  assert.deepEqual(gruposPorResponsavel(undefined), []);
});

test("pacientePrincipal: paciente da sessao mais antiga, empate pelo menor id", () => {
  const sessoes = [
    { id: 9, data: "2026-11-10", horario: "10:00:00", paciente: 2 },
    { id: 4, data: "2026-11-03", horario: "15:00:00", paciente: 1 },
    { id: 5, data: "2026-11-03", horario: "09:00:00", paciente: 3 },
  ];
  assert.equal(pacientePrincipal(sessoes), 3);
  assert.equal(
    pacientePrincipal([
      { id: 8, data: "2026-11-03", horario: "09:00:00", paciente: 2 },
      { id: 7, data: "2026-11-03", horario: "09:00:00", paciente: 1 },
    ]),
    1
  );
  assert.equal(pacientePrincipal([]), null);
});

const grupo = (id, nome, responsaveis, sessoes) => ({
  paciente: { id, nome },
  responsaveis: responsaveis.map((r) => ({ id: r })),
  sessoes,
});

test("planoDeCobrancasDoMes: um por paciente com um responsável, com total e sessões futuras", () => {
  const plano = planoDeCobrancasDoMes(
    [
      grupo(1, "Ana", [10], [{ id: 1, data: "2026-12-01", saldo: 100.1 }, { id: 2, data: "2026-12-15", saldo: 100.2 }]),
      grupo(2, "Bia", [11], [{ id: 3, data: "2026-12-04", saldo: 80 }]),
    ],
    "2026-12-04",
  );
  assert.deepEqual(plano.cobrancas.map((c) => c.principalId), [1, 2]);
  assert.deepEqual(plano.deFora, []);
  assert.equal(plano.qtdSessoes, 3);
  assert.equal(plano.total, 280.3);
  // A sessão de hoje não conta como futura.
  assert.equal(plano.qtdFuturas, 1);
});

test("planoDeCobrancasDoMes: sem responsável ou com vários fica de fora, e não entra no total", () => {
  const plano = planoDeCobrancasDoMes(
    [
      grupo(1, "Ana", [], [{ id: 1, data: "2026-11-01", saldo: 100 }]),
      grupo(2, "Bia", [11, 12], [{ id: 2, data: "2026-11-02", saldo: 80 }]),
      grupo(3, "Caio", [13], [{ id: 3, data: "2026-11-03", saldo: 50 }]),
    ],
    "2026-12-04",
  );
  assert.deepEqual(plano.cobrancas.map((c) => c.principalId), [3]);
  assert.deepEqual(plano.deFora, [
    { id: 1, nome: "Ana", motivo: "sem responsável financeiro" },
    { id: 2, nome: "Bia", motivo: "mais de um responsável financeiro" },
  ]);
  assert.equal(plano.total, 50);
  assert.equal(plano.qtdSessoes, 1);
  assert.equal(plano.qtdFuturas, 0);
});

// Mãe (paciente 1) paga por ela e pelo filho (paciente 2); dados fictícios.
const maePagadora = { id: 10, nome: "Mãe Exemplo", paciente_vinculado: 1, documento: "recibo", nota_por_sessao: false };
const filhoProprio = { id: 20, nome: "Filho Exemplo", paciente_vinculado: 2, documento: "nota_fiscal", nota_por_sessao: true };
const familia = ({ principal = true, sessoesDaMae = [{ id: 1, data: "2026-11-10", horario: "10:00", saldo: 200 }] } = {}) => [
  ...(sessoesDaMae.length
    ? [{ paciente: { id: 1, nome: "Mãe Exemplo" }, responsaveis: [maePagadora], sessoes: sessoesDaMae, tipoDocumentoPadrao: "recibo", emissaoPorPadrao: "cobranca" }]
    : []),
  {
    paciente: { id: 2, nome: "Filho Exemplo" },
    responsaveis: [filhoProprio, { ...maePagadora, principal }],
    sessoes: [{ id: 2, data: "2026-11-03", horario: "09:00", saldo: 150 }],
    tipoDocumentoPadrao: "nota_fiscal",
    emissaoPorPadrao: "sessao",
  },
];

test("escolherResponsavel: sem escolha usa o principal; escolha inválida não cai nele", () => {
  const lista = [{ id: 5 }, { id: 6, principal: true }];
  assert.deepEqual(escolherResponsavel(lista, null), { id: 6 });
  assert.deepEqual(escolherResponsavel(lista, ""), { id: 6 });
  assert.deepEqual(escolherResponsavel(lista, "5"), { id: 5 });
  assert.ok(escolherResponsavel(lista, 99).error);
});

test("documentoDaCobranca: o do pagador que é paciente; senão, o padrão", () => {
  const padrao = { tipoDocumento: "nota_fiscal", emissaoPor: "sessao" };
  assert.deepEqual(documentoDaCobranca(maePagadora, padrao), { tipoDocumento: "recibo", emissaoPor: "cobranca" });
  assert.deepEqual(documentoDaCobranca({ ...maePagadora, documento: null }, padrao), { tipoDocumento: "nenhum", emissaoPor: "cobranca" });
  assert.deepEqual(documentoDaCobranca({ id: 3, paciente_vinculado: null }, padrao), padrao);
  assert.deepEqual(documentoDaCobranca({ id: 3, paciente_vinculado: 9 }, padrao), padrao);
  assert.deepEqual(documentoDaCobranca(null, padrao), padrao);
});

test("documentoDoRecebimento: o da cobrança vale sobre o cadastro; avulso segue o cadastro", () => {
  assert.equal(documentoDoRecebimento({ cobranca: { tipo_documento: "nota_fiscal" }, documentoPaciente: "recibo" }), "nota_fiscal");
  assert.equal(documentoDoRecebimento({ cobranca: { tipo_documento: "recibo" }, documentoPaciente: null }), "recibo");
  assert.equal(documentoDoRecebimento({ cobranca: { tipo_documento: "nenhum" }, documentoPaciente: "recibo" }), "nenhum");
  assert.equal(documentoDoRecebimento({ cobranca: null, documentoPaciente: "recibo" }), "recibo");
});

test("pacientePrincipal: quem paga, se tem sessão, mesmo sem ser a mais antiga", () => {
  const sessoes = [{ id: 1, data: "2026-11-03", paciente: 2 }, { id: 2, data: "2026-11-10", paciente: 1 }];
  assert.equal(pacientePrincipal(sessoes, 1), 1);
  assert.equal(pacientePrincipal(sessoes, 7), 2);
  assert.equal(pacientePrincipal(sessoes), 2);
});

test("planoDeCobrancasDoMes: pagador que é paciente e dependente numa cobrança só, no documento do pagador", () => {
  const plano = planoDeCobrancasDoMes(familia(), "2026-12-16");
  assert.equal(plano.cobrancas.length, 1);
  const [c] = plano.cobrancas;
  assert.equal(c.responsavelId, 10);
  assert.equal(c.principalId, 1);
  assert.deepEqual([...c.sessaoIds].sort(), [1, 2]);
  assert.equal(c.total, 350);
  assert.equal(c.tipoDocumento, "recibo");
  assert.equal(c.emissaoPor, "cobranca");
  assert.deepEqual(plano.conjuntas, [
    { responsavelId: 10, pagador: "Mãe Exemplo", nomes: ["Mãe Exemplo", "Filho Exemplo"], separada: false },
  ]);
  assert.equal(plano.comEscolha[0].responsavelId, 10);
});

test("planoDeCobrancasDoMes: separar mantém o pagador e o documento dele", () => {
  const plano = planoDeCobrancasDoMes(familia(), "2026-12-16", { separados: ["10"] });
  assert.deepEqual(plano.cobrancas.map((c) => [c.principalId, c.responsavelId, c.tipoDocumento, c.total]), [
    [1, 10, "recibo", 200],
    [2, 10, "recibo", 150],
  ]);
  assert.equal(plano.total, 350);
  assert.equal(plano.conjuntas[0].separada, true);
});

test("planoDeCobrancasDoMes: só o dependente com sessão fica no nome dele, com o documento do pagador", () => {
  const plano = planoDeCobrancasDoMes(familia({ sessoesDaMae: [] }), "2026-12-16");
  assert.deepEqual(plano.cobrancas.map((c) => [c.principalId, c.responsavelId, c.tipoDocumento]), [[2, 10, "recibo"]]);
  assert.deepEqual(plano.conjuntas, []);
});

test("planoDeCobrancasDoMes: sem principal fica de fora até escolher; a escolha vale sobre o principal", () => {
  const sem = planoDeCobrancasDoMes(familia({ principal: false }), "2026-12-16");
  assert.deepEqual(sem.cobrancas.map((c) => c.principalId), [1]);
  assert.deepEqual(sem.deFora, [{ id: 2, nome: "Filho Exemplo", motivo: "mais de um responsável financeiro" }]);
  assert.equal(sem.comEscolha[0].responsavelId, null);
  assert.equal(planoDeCobrancasDoMes(familia({ principal: false }), "2026-12-16", { escolhas: { 2: "10" } }).cobrancas.length, 1);
  const proprio = planoDeCobrancasDoMes(familia(), "2026-12-16", { escolhas: { 2: "20" } });
  assert.deepEqual(proprio.cobrancas.map((c) => [c.responsavelId, c.tipoDocumento]), [[10, "recibo"], [20, "nota_fiscal"]]);
  assert.equal(planoDeCobrancasDoMes(familia(), "2026-12-16", { escolhas: { 2: "99" } }).deFora.length, 1);
});

test("planoDeCobrancasDoMes: irmãos com responsável que não é paciente continuam separados", () => {
  const avulso = { id: 30, nome: "Pai Exemplo", paciente_vinculado: null };
  const irmao = (id) => ({
    paciente: { id, nome: `Irmão ${id}` },
    responsaveis: [avulso],
    sessoes: [{ id, data: "2026-11-03", saldo: 100 }],
    tipoDocumentoPadrao: "recibo",
    emissaoPorPadrao: "cobranca",
  });
  const plano = planoDeCobrancasDoMes([irmao(3), irmao(4)], "2026-12-16");
  assert.equal(plano.cobrancas.length, 2);
  assert.deepEqual(plano.conjuntas, []);
});

const cobrancaDeExemplo = (extra = {}) => ({
  paciente: { id: 7 },
  valor_total: 250.5,
  nomes_pacientes: ["Paciente Alfa"],
  ResponsavelFinanceiro: { id: 1, nome: "Paciente Alfa", paciente_vinculado: 7 },
  sessoes: [
    { data: "2026-10-05", horario: "10:00:00", valor: 100, pacienteNome: "Paciente Alfa" },
    { data: "2026-10-12", horario: "10:00:00", valor: 150.5, pacienteNome: "Paciente Alfa" },
  ],
  ...extra,
});

test("textoDeCobranca: datas, valor de cada atendimento e total", () => {
  assert.equal(
    textoDeCobranca(cobrancaDeExemplo()),
    [
      "Olá! Tudo bem?",
      "",
      "Seguem os atendimentos para pagamento:",
      "",
      "• 05/10/2026 - R$ 100,00",
      "• 12/10/2026 - R$ 150,50",
      "",
      "*Total: R$ 250,50*",
      "",
      "Qualquer dúvida, estou à disposição.",
    ].join("\n"),
  );
});

test("textoDeCobranca: quando quem paga é outra pessoa, diz de quem são os atendimentos", () => {
  const texto = textoDeCobranca(
    cobrancaDeExemplo({ ResponsavelFinanceiro: { id: 2, nome: "Resp Alfa", paciente_vinculado: null } }),
  );
  assert.ok(texto.includes("Seguem os atendimentos de Paciente Alfa para pagamento:"), texto);
});

test("textoDeCobranca: cobrança conjunta nomeia o paciente em cada linha", () => {
  const texto = textoDeCobranca(
    cobrancaDeExemplo({
      nomes_pacientes: ["Ana", "Bia", "Caio"],
      sessoes: [
        { data: "2026-10-05", valor: 100, pacienteNome: "Ana" },
        { data: "2026-10-06", valor: 150.5, pacienteNome: "Bia" },
      ],
    }),
  );
  assert.ok(texto.includes("Seguem os atendimentos de Ana, Bia e Caio para pagamento:"), texto);
  assert.ok(texto.includes("• 05/10/2026 - Ana - R$ 100,00\n• 06/10/2026 - Bia - R$ 150,50"), texto);
});

test("textoDeCobranca: com chave PIX cadastrada, ela vai depois do total, em linha própria", () => {
  const texto = textoDeCobranca(cobrancaDeExemplo(), { chavePix: "  pix-ficticio@example.invalid  " });
  assert.ok(
    texto.includes("*Total: R$ 250,50*\n\nChave PIX:\npix-ficticio@example.invalid\n\nQualquer dúvida"),
    texto,
  );
});

test("textoDeCobranca: chave vazia não deixa linha sobrando", () => {
  const semNada = textoDeCobranca(cobrancaDeExemplo());
  for (const chavePix of [null, "", "   "]) {
    assert.equal(textoDeCobranca(cobrancaDeExemplo(), { chavePix }), semNada);
  }
});

test("mesEfetivo: URL vence o cookie, cookie vence o vazio", () => {
  assert.equal(mesEfetivo({ param: "2026-11", cookie: "2026-10" }), "2026-11");
  assert.equal(mesEfetivo({ param: undefined, cookie: "2026-10" }), "2026-10");
  assert.equal(mesEfetivo({ param: undefined, cookie: undefined }), null);
});

test("mesEfetivo: ?mes=todos força todos mesmo com cookie", () => {
  assert.equal(mesEfetivo({ param: "todos", cookie: "2026-10" }), null);
});

test("mesEfetivo: valores inválidos são ignorados", () => {
  assert.equal(mesEfetivo({ param: "lixo", cookie: "2026-10" }), "2026-10");
  assert.equal(mesEfetivo({ param: ["2026-11", "2026-12"], cookie: "2026-10" }), "2026-10");
  assert.equal(mesEfetivo({ param: undefined, cookie: "2026-13" }), null);
  assert.equal(mesEfetivo({ param: undefined, cookie: "9999-01" }), null);
});

test("sessaoNoMes: usa a data da sessão, sem fuso", () => {
  assert.equal(sessaoNoMes({ data: "2026-11-30" }, "2026-12"), false);
  assert.equal(sessaoNoMes({ data: "2026-12-01" }, "2026-12"), true);
  assert.equal(sessaoNoMes({ data: "2026-12-31" }, "2026-12"), true);
  assert.equal(sessaoNoMes({ data: null }, "2026-12"), false);
  assert.equal(sessaoNoMes({ data: "2026-12-05" }, null), true);
});

test("intervaloDaCompetencia: vira o ano em dezembro", () => {
  assert.deepEqual(intervaloDaCompetencia("2026-12"), { inicio: "2026-12-01", fim: "2027-01-01" });
  assert.deepEqual(intervaloDaCompetencia("2026-01"), { inicio: "2026-01-01", fim: "2026-02-01" });
});

test("rotuloCompetencia e resumoCompetencia", () => {
  assert.equal(rotuloCompetencia("2026-01"), "Janeiro/2026");
  const sessoes = ["sessão", "sessões"];
  assert.equal(resumoCompetencia({ mes: "2026-12", qtd: 5, total: 38, substantivo: sessoes }), "5 sessões em Dezembro/2026 (38 no total)");
  assert.equal(resumoCompetencia({ mes: "2026-12", qtd: 1, substantivo: ["cobrança", "cobranças"] }), "1 cobrança em Dezembro/2026");
  assert.equal(resumoCompetencia({ mes: "2026-12", qtd: 0, total: 3, substantivo: sessoes }), "0 sessões em Dezembro/2026 (3 no total)");
});
