import test from "node:test";
import assert from "node:assert/strict";
import { TERMO_VERSAO } from "./constantes.js";
import { checklistDoEmissor, emissorAtivoNoAmbiente, gerarIssuerCode, precisaNovoIssuer } from "./emissor.js";

// Dados fictícios (o repositório é público).
const emissor = (extra = {}) => ({
  owner: "11111111-1111-4111-8111-111111111111",
  modo: "rebots",
  issuer_code: "psiagente-teste-1",
  emissor_ambiente: "producao",
  emissor_ativo_em: "2026-12-01T12:00:00.000Z",
  bloqueio_codigo: null,
  ...extra,
});

test("emissorAtivoNoAmbiente: emissor ativado em outro ambiente conta como inativo", () => {
  assert.equal(emissorAtivoNoAmbiente(emissor({ emissor_ambiente: "sandbox" }), "producao"), false);
  assert.equal(emissorAtivoNoAmbiente(emissor({ emissor_ambiente: null }), "producao"), false);
});

test("emissorAtivoNoAmbiente: emissor com bloqueio gravado não está ativo", () => {
  assert.equal(emissorAtivoNoAmbiente(emissor({ bloqueio_codigo: "31" }), "producao"), false);
});

test("emissorAtivoNoAmbiente: emissor ativado, no mesmo ambiente e sem bloqueio está ativo", () => {
  assert.equal(emissorAtivoNoAmbiente(emissor(), "producao"), true);
});

// ---------------------------------------------------------------- checklistDoEmissor

// CPFs fictícios com dígitos verificadores corretos.
const CPF_A = "11144477735";
const CPF_B = "52998224725";

// Emissor com tudo declarado e termo na versão atual.
const emissorPronto = (extra = {}) => ({
  owner: "11111111-1111-4111-8111-111111111111",
  liberado: true,
  procuracao_declarada_em: "2026-12-01T10:00:00.000Z",
  duas_etapas_conferida_em: "2026-12-01T10:05:00.000Z",
  aceite_em: "2026-12-01T10:10:00.000Z",
  aceite_versao: TERMO_VERSAO,
  ...extra,
});
const usuario = (extra = {}) => ({ cpf: CPF_A, crp: "CRP 06/12345", ...extra });
const chaves = (checklist) => checklist.itens.map((i) => i.chave);
const item = (checklist, chave) => checklist.itens.find((i) => i.chave === chave);

test("checklistDoEmissor: tudo cumprido fica completo, com o CRP normalizado", () => {
  const c = checklistDoEmissor({ emissor: emissorPronto(), usuario: usuario(), ambienteApi: "producao" });
  assert.equal(c.completo, true);
  assert.equal(c.registroNormalizado, "CRP-06/12345");
  assert.deepEqual(chaves(c), ["cpf", "registro", "liberado", "procuracao", "duas_etapas", "termo"]);
  assert.ok(c.itens.every((i) => i.ok === true));
  assert.ok(c.itens.every((i) => typeof i.rotulo === "string" && i.rotulo.length > 0));
});

test("checklistDoEmissor: sem a declaração da procuração o checklist não fecha", () => {
  const c = checklistDoEmissor({
    emissor: emissorPronto({ procuracao_declarada_em: null }),
    usuario: usuario(),
    ambienteApi: "producao",
  });
  assert.equal(c.completo, false);
  assert.equal(item(c, "procuracao").ok, false);
  // Só o item que falta fica pendente.
  assert.deepEqual(
    c.itens.filter((i) => !i.ok).map((i) => i.chave),
    ["procuracao"],
  );
});

test("checklistDoEmissor: sem a conferência das duas etapas o item fica pendente", () => {
  const c = checklistDoEmissor({
    emissor: emissorPronto({ duas_etapas_conferida_em: null }),
    usuario: usuario(),
    ambienteApi: "producao",
  });
  assert.equal(c.completo, false);
  assert.equal(item(c, "duas_etapas").ok, false);
});

test("checklistDoEmissor: aceite de uma versão antiga do termo não vale", () => {
  const c = checklistDoEmissor({
    emissor: emissorPronto({ aceite_versao: "2025-01-01" }),
    usuario: usuario(),
    ambienteApi: "producao",
  });
  assert.equal(c.completo, false);
  assert.equal(item(c, "termo").ok, false);
});

test("checklistDoEmissor: versão certa do termo sem a data do aceite também não vale", () => {
  const c = checklistDoEmissor({
    emissor: emissorPronto({ aceite_em: null }),
    usuario: usuario(),
    ambienteApi: "producao",
  });
  assert.equal(item(c, "termo").ok, false);
});

test("checklistDoEmissor: CRP que não se normaliza deixa o registro pendente", () => {
  const c = checklistDoEmissor({ emissor: emissorPronto(), usuario: usuario({ crp: "123" }), ambienteApi: "producao" });
  assert.equal(c.completo, false);
  assert.equal(item(c, "registro").ok, false);
  assert.equal(c.registroNormalizado, null);

  const semCrp = checklistDoEmissor({ emissor: emissorPronto(), usuario: usuario({ crp: null }), ambienteApi: "producao" });
  assert.equal(item(semCrp, "registro").ok, false);
  assert.equal(semCrp.registroNormalizado, null);
});

test("checklistDoEmissor: CPF exige os dígitos verificadores, não só 11 dígitos", () => {
  // 11 dígitos mas dígitos verificadores errados (o cpfValido antigo aceitaria).
  const errado = checklistDoEmissor({ emissor: emissorPronto(), usuario: usuario({ cpf: "12345678900" }), ambienteApi: "producao" });
  assert.equal(item(errado, "cpf").ok, false);
  assert.equal(errado.completo, false);

  const ausente = checklistDoEmissor({ emissor: emissorPronto(), usuario: usuario({ cpf: null }), ambienteApi: "producao" });
  assert.equal(item(ausente, "cpf").ok, false);

  const formatado = checklistDoEmissor({ emissor: emissorPronto(), usuario: usuario({ cpf: "111.444.777-35" }), ambienteApi: "producao" });
  assert.equal(item(formatado, "cpf").ok, true);
});

test("checklistDoEmissor: sem liberação do administrador o item liberado fica pendente", () => {
  const c = checklistDoEmissor({ emissor: emissorPronto({ liberado: false }), usuario: usuario(), ambienteApi: "producao" });
  assert.equal(c.completo, false);
  assert.equal(item(c, "liberado").ok, false);
});

test("checklistDoEmissor: liberado só vale se for exatamente true", () => {
  const c = checklistDoEmissor({ emissor: emissorPronto({ liberado: "true" }), usuario: usuario(), ambienteApi: "producao" });
  assert.equal(item(c, "liberado").ok, false);
});

test("checklistDoEmissor: sem linha de emissor nada do emissor está cumprido", () => {
  for (const emissor of [null, undefined]) {
    const c = checklistDoEmissor({ emissor, usuario: usuario(), ambienteApi: "producao" });
    assert.equal(c.completo, false);
    assert.deepEqual(
      c.itens.filter((i) => !i.ok).map((i) => i.chave),
      ["liberado", "procuracao", "duas_etapas", "termo"],
    );
    // Os itens do cadastro do usuário continuam valendo.
    assert.equal(item(c, "cpf").ok, true);
    assert.equal(item(c, "registro").ok, true);
  }
});

test("checklistDoEmissor: sem o usuário nada do cadastro está cumprido", () => {
  const c = checklistDoEmissor({ emissor: emissorPronto(), usuario: undefined, ambienteApi: "producao" });
  assert.equal(c.completo, false);
  assert.equal(item(c, "cpf").ok, false);
  assert.equal(item(c, "registro").ok, false);
  assert.equal(c.registroNormalizado, null);
});

test("checklistDoEmissor: informa se o emissor já está ativo no ambiente pedido", () => {
  const ativo = emissorPronto({
    issuer_code: "psi_111111111111_v1",
    emissor_ativo_em: "2026-12-02T10:00:00.000Z",
    emissor_ambiente: "producao",
  });
  assert.equal(checklistDoEmissor({ emissor: ativo, usuario: usuario(), ambienteApi: "producao" }).ativo, true);
  // Ativado no sandbox conta como inativo em produção: pede nova ativação.
  assert.equal(checklistDoEmissor({ emissor: ativo, usuario: usuario(), ambienteApi: "sandbox" }).ativo, false);
  assert.equal(checklistDoEmissor({ emissor: emissorPronto(), usuario: usuario(), ambienteApi: "producao" }).ativo, false);
});

// ---------------------------------------------------------------- gerarIssuerCode

test("gerarIssuerCode: 'psi_' + 12 primeiros hex do dono + '_v' + versão", () => {
  assert.equal(gerarIssuerCode("0123abcd-0000-4000-8000-000000000001", 2), "psi_0123abcd0000_v2");
  assert.equal(gerarIssuerCode("0123abcd-0000-4000-8000-000000000001", 1), "psi_0123abcd0000_v1");
});

test("gerarIssuerCode: é estável e não depende de maiúsculas do UUID", () => {
  const minusculo = gerarIssuerCode("0123abcd-0000-4000-8000-000000000001", 3);
  assert.equal(gerarIssuerCode("0123ABCD-0000-4000-8000-000000000001", 3), minusculo);
  assert.equal(gerarIssuerCode("0123abcd-0000-4000-8000-000000000001", 3), minusculo);
});

test("gerarIssuerCode: versões diferentes dão códigos diferentes", () => {
  const owner = "0123abcd-0000-4000-8000-000000000001";
  assert.notEqual(gerarIssuerCode(owner, 1), gerarIssuerCode(owner, 2));
});

test("gerarIssuerCode: dono ou versão inválidos lançam em vez de gerar um código ambíguo", () => {
  assert.throws(() => gerarIssuerCode("", 1), TypeError);
  assert.throws(() => gerarIssuerCode(null, 1), TypeError);
  assert.throws(() => gerarIssuerCode("abc", 1), TypeError);
  assert.throws(() => gerarIssuerCode("0123abcd-0000-4000-8000-000000000001", 0), TypeError);
  assert.throws(() => gerarIssuerCode("0123abcd-0000-4000-8000-000000000001", 1.5), TypeError);
  assert.throws(() => gerarIssuerCode("0123abcd-0000-4000-8000-000000000001", "2"), TypeError);
});

// ---------------------------------------------------------------- precisaNovoIssuer

test("precisaNovoIssuer: verdadeiro só quando o CPF atual difere do já enviado à Rebots", () => {
  assert.equal(precisaNovoIssuer({ cpf_emissor: CPF_A }, CPF_B), true);
});

test("precisaNovoIssuer: mesmo CPF (mesmo formatado) não pede novo emissor", () => {
  assert.equal(precisaNovoIssuer({ cpf_emissor: CPF_A }, CPF_A), false);
  assert.equal(precisaNovoIssuer({ cpf_emissor: CPF_A }, "111.444.777-35"), false);
});

test("precisaNovoIssuer: sem CPF enviado ainda (primeira ativação) não há o que trocar", () => {
  assert.equal(precisaNovoIssuer({ cpf_emissor: null }, CPF_A), false);
  assert.equal(precisaNovoIssuer({}, CPF_A), false);
  assert.equal(precisaNovoIssuer(null, CPF_A), false);
  assert.equal(precisaNovoIssuer(undefined, CPF_A), false);
});
