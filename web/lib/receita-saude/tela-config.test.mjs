import test from "node:test";
import assert from "node:assert/strict";
import { PRECO_PROCESSAMENTO_CENTAVOS, TERMO_VERSAO } from "./constantes.js";
import { ambienteOuNull, estadoDaTela } from "./tela-config.js";
import {
  CNPJ_DA_PSIAGENTE,
  PASSO_A_PASSO,
  PRECO_POR_PROCESSAMENTO_TEXTO,
  TERMO_ITENS,
  TERMO_TITULO,
} from "./termo.js";

// Tudo fictício: CPF de exemplo com dígitos verificadores válidos, CRP inventado, datas de teste.
const CPF_VALIDO = "529.982.247-25";
const CRP_VALIDO = "CRP 05/54321";
const USUARIO = { cpf: CPF_VALIDO, crp: CRP_VALIDO };

const emissorCompleto = (extra = {}) => ({
  liberado: true,
  modo: "rebots",
  emissao_automatica: true,
  procuracao_declarada_em: "2026-12-20T15:00:00Z",
  duas_etapas_conferida_em: "2026-12-20T15:01:00Z",
  aceite_em: "2026-12-21T12:00:00Z",
  aceite_versao: TERMO_VERSAO,
  ...extra,
});

const emissorAtivo = (extra = {}) =>
  emissorCompleto({
    issuer_code: "psi_abcdef123456_v1",
    emissor_ativo_em: "2026-12-21T13:00:00Z",
    emissor_ambiente: "sandbox",
    ...extra,
  });

const tela = (parcial) => estadoDaTela({ temCarneLeao: true, usuario: USUARIO, ambienteApi: "sandbox", ...parcial });

test("plano sem Carnê-Leão: só o aviso, mesmo com emissor liberado", () => {
  const estado = tela({ temCarneLeao: false, emissor: emissorCompleto() });
  assert.equal(estado.tela, "plano");
  assert.equal(estado.itens, undefined);
});

test("sem liberação (ou sem linha de emissor): só o pedido de liberação, sem checklist", () => {
  for (const emissor of [null, undefined, { liberado: false, modo: "exportacao" }, { modo: "rebots" }]) {
    const estado = tela({ emissor });
    assert.equal(estado.tela, "liberacao");
    assert.equal(estado.itens, undefined);
    assert.equal(estado.podeAtivar, undefined);
  }
});

test("plano rebaixado ou liberação retirada: a saída continua oferecida a quem está no recurso", () => {
  const noRecurso = emissorAtivo({ liberado: false });
  assert.deepEqual(tela({ emissor: noRecurso }).saida, { modoRebots: true, emissorAtivado: true });
  assert.deepEqual(tela({ temCarneLeao: false, emissor: noRecurso }).saida, { modoRebots: true, emissorAtivado: true });
  assert.deepEqual(tela({ emissor: null }).saida, { modoRebots: false, emissorAtivado: false });
  assert.deepEqual(tela({ emissor: { liberado: false, modo: "exportacao" } }).saida, {
    modoRebots: false,
    emissorAtivado: false,
  });
});

test("liberado em modo exportação: tela de configuração, sem ativar", () => {
  const estado = tela({ emissor: emissorCompleto({ modo: "exportacao" }) });
  assert.equal(estado.tela, "configuracao");
  assert.equal(estado.modo, "exportacao");
  assert.equal(estado.podeAtivar, false);
  assert.equal(estado.mostrarChave, false);
});

test("modo desconhecido ou ausente cai em exportação", () => {
  assert.equal(tela({ emissor: { liberado: true } }).modo, "exportacao");
  assert.equal(tela({ emissor: { liberado: true, modo: "qualquer" } }).modo, "exportacao");
});

test("rebots com itens pendentes: seis itens na ordem, Ativar bloqueado", () => {
  const estado = tela({ emissor: { liberado: true, modo: "rebots" } });
  assert.deepEqual(
    estado.itens.map((i) => [i.chave, i.ok]),
    [
      ["cpf", true],
      ["registro", true],
      ["liberado", true],
      ["procuracao", false],
      ["duas_etapas", false],
      ["termo", false],
    ],
  );
  assert.equal(estado.cumpridos, 3);
  assert.equal(estado.total, 6);
  assert.equal(estado.completo, false);
  assert.equal(estado.podeAtivar, false);
  assert.equal(estado.situacao, "inativo");
  assert.equal(estado.termoAceito, false);
  assert.equal(estado.procuracaoEm, null);
});

test("CPF ou CRP do cadastro inválidos deixam o item pendente e o Ativar bloqueado", () => {
  const semCpf = tela({ emissor: emissorCompleto(), usuario: { cpf: "111.111.111-11", crp: CRP_VALIDO } });
  assert.equal(semCpf.itens.find((i) => i.chave === "cpf").ok, false);
  assert.equal(semCpf.podeAtivar, false);
  const semCrp = tela({ emissor: emissorCompleto(), usuario: { cpf: CPF_VALIDO, crp: "" } });
  assert.equal(semCrp.itens.find((i) => i.chave === "registro").ok, false);
  assert.equal(semCrp.podeAtivar, false);
});

test("checklist completo: Ativar liberado; as declarações aparecem como feitas, com a data de Brasília", () => {
  const estado = tela({ emissor: emissorCompleto() });
  assert.equal(estado.completo, true);
  assert.equal(estado.podeAtivar, true);
  assert.equal(estado.cumpridos, 6);
  assert.equal(estado.procuracaoEm, "20/12/2026");
  assert.equal(estado.duasEtapasEm, "20/12/2026");
  assert.equal(estado.termoAceito, true);
  assert.equal(estado.aceiteEm, "21/12/2026");
});

test("a data usa o dia de Brasília, não o de UTC", () => {
  const estado = tela({ emissor: emissorCompleto({ procuracao_declarada_em: "2026-12-21T01:30:00Z" }) });
  assert.equal(estado.procuracaoEm, "20/12/2026");
});

test("termo aceito numa versão antiga pede novo aceite", () => {
  const estado = tela({ emissor: emissorCompleto({ aceite_versao: "2020-01-01" }) });
  assert.equal(estado.termoAceito, false);
  assert.equal(estado.termoDesatualizado, true);
  assert.equal(estado.podeAtivar, false);
});

test("termo nunca aceito não conta como desatualizado", () => {
  const estado = tela({ emissor: emissorCompleto({ aceite_em: null, aceite_versao: null }) });
  assert.equal(estado.termoAceito, false);
  assert.equal(estado.termoDesatualizado, false);
});

test("emissor ativo neste ambiente: situação ativa, sem Ativar, com a chave de emissão automática", () => {
  const estado = tela({ emissor: emissorAtivo() });
  assert.equal(estado.situacao, "ativo");
  assert.equal(estado.podeAtivar, false);
  assert.equal(estado.mostrarChave, true);
  assert.equal(estado.emissaoAutomatica, true);
  assert.equal(estado.temEmissorAtivado, true);
  assert.equal(estado.ativoDesde, "21/12/2026");
  assert.equal(estado.ativadoEmOutroAmbiente, false);
  assert.equal(estado.bloqueio, null);
});

test("a chave de emissão automática reflete o que está gravado", () => {
  assert.equal(tela({ emissor: emissorAtivo({ emissao_automatica: false }) }).emissaoAutomatica, false);
});

test("emissor ativado no outro ambiente conta como inativo aqui e pede nova ativação", () => {
  const estado = tela({ emissor: emissorAtivo({ emissor_ambiente: "producao" }), ambienteApi: "sandbox" });
  assert.equal(estado.situacao, "inativo");
  assert.equal(estado.ativadoEmOutroAmbiente, true);
  assert.equal(estado.podeAtivar, true);
  assert.equal(estado.temEmissorAtivado, true);
  assert.equal(estado.mostrarChave, false);
});

test("bloqueio: mostra a mensagem em português e permite reativar com o checklist completo", () => {
  const emissor = emissorAtivo({
    bloqueio_codigo: "31",
    bloqueio_mensagem: "A procuração para a PsiAgente não foi concedida ou já expirou.",
    bloqueio_em: "2026-12-21T16:00:00Z",
  });
  const estado = tela({ emissor });
  assert.equal(estado.situacao, "bloqueado");
  assert.equal(estado.bloqueio.mensagem, "A procuração para a PsiAgente não foi concedida ou já expirou.");
  assert.equal(estado.bloqueio.desde, "21/12/2026");
  assert.equal(estado.podeAtivar, true);
  assert.equal(estado.mostrarChave, true);
});

test("bloqueio sem mensagem gravada usa um texto neutro, nunca vazio", () => {
  const estado = tela({ emissor: emissorAtivo({ bloqueio_codigo: "31", bloqueio_mensagem: null }) });
  assert.match(estado.bloqueio.mensagem, /cadastro/);
});

test("sandbox só quando a API é do sandbox", () => {
  assert.equal(tela({ emissor: emissorCompleto(), ambienteApi: "sandbox" }).sandbox, true);
  assert.equal(tela({ emissor: emissorCompleto(), ambienteApi: "producao" }).sandbox, false);
});

test("API sem ambiente (variável ausente): a tela abre, mas não deixa ativar", () => {
  const estado = tela({ emissor: emissorCompleto(), ambienteApi: null });
  assert.equal(estado.tela, "configuracao");
  assert.equal(estado.configurado, false);
  assert.equal(estado.sandbox, false);
  assert.equal(estado.completo, true);
  assert.equal(estado.podeAtivar, false);
});

test("ambienteOuNull: sandbox, produção e valores inválidos", () => {
  assert.equal(ambienteOuNull("https://sandbox.rebots.example/v2"), "sandbox");
  assert.equal(ambienteOuNull("https://api.rebots.example/v2"), "producao");
  assert.equal(ambienteOuNull(undefined), null);
  assert.equal(ambienteOuNull(""), null);
  assert.equal(ambienteOuNull("isto nao e uma url"), null);
});

test("o estado devolvido não carrega CPF, CRP nem o código do emissor", () => {
  const texto = JSON.stringify(tela({ emissor: emissorAtivo({ cpf_emissor: "52998224725", registro_emissor: "CRP-05/54321" }) }));
  assert.equal(texto.includes("52998224725"), false);
  assert.equal(texto.includes("529.982"), false);
  assert.equal(texto.includes("54321"), false);
  assert.equal(texto.includes("psi_abcdef"), false);
});

// ------------------------------------------------------------------ textos (termo.js)

test("preço: texto único tirado da constante, sem franquia nem excedente", () => {
  assert.equal(PRECO_PROCESSAMENTO_CENTAVOS, 31);
  assert.equal(PRECO_POR_PROCESSAMENTO_TEXTO, "R$ 0,31 por processamento (cada emissão ou cancelamento)");
});

test("termo cobre os seis assuntos, cita o preço e não revela pacote nem franquia", () => {
  assert.deepEqual(
    TERMO_ITENS.map((i) => i.chave),
    ["autorizacao", "dados", "responsabilidade", "preco", "revogacao", "teste"],
  );
  const tudo = [TERMO_TITULO, ...TERMO_ITENS.flatMap((i) => [i.titulo, i.texto])].join("\n");
  assert.match(tudo, /Rebots/);
  assert.match(tudo, /R\$ 0,31 por processamento \(cada emissão ou cancelamento\)/);
  assert.match(tudo, /e-CAC/);
  assert.match(tudo, /sem validade fiscal|não têm validade fiscal/);
  assert.doesNotMatch(tudo, /franquia|excedente|inclus|pacote|contrato/i);
});

test("passo a passo: um bloco para cada item do checklist (menos a liberação), com o serviço certo da procuração", () => {
  const estado = tela({ emissor: emissorCompleto() });
  assert.equal(PASSO_A_PASSO.liberado, undefined);
  for (const item of estado.itens.filter((i) => i.chave !== "liberado")) {
    assert.ok(PASSO_A_PASSO[item.chave]?.passos.length > 0, `sem passos para ${item.chave}`);
  }
  const procuracao = PASSO_A_PASSO.procuracao.passos.join("\n");
  assert.match(procuracao, /IRPF - Carnê Leão Web/);
  assert.match(procuracao, /prata ou ouro/);
  assert.match(procuracao, /Carnê-Leão Web do ano-calendário/);
  assert.ok(procuracao.includes(CNPJ_DA_PSIAGENTE));
  assert.match(PASSO_A_PASSO.duas_etapas.passos.join("\n"), /Desative a verificação em duas etapas/);
});
