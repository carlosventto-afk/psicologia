import test from "node:test";
import assert from "node:assert/strict";
import { consumoDosMeses, dataBrasilia, mesBrasilia, resumirConsumo } from "./consumo.js";

test("23h50 de 31/01 em Brasília ainda é janeiro, apesar de já ser fevereiro em UTC", () => {
  assert.equal(mesBrasilia("2027-02-01T02:50:00Z"), "2027-01");
  assert.equal(dataBrasilia("2027-02-01T02:50:00Z"), "2027-01-31");
});
test("00h10 de 01/02 em Brasília já é fevereiro", () => {
  assert.equal(mesBrasilia("2027-02-01T03:10:00Z"), "2027-02");
});
test("conta emissões, cancelamentos e falhas só do mês e só de produção, a R$ 0,31", () => {
  const l = [
    { acao: "issue", sucesso: true, ambiente: "producao", ocorrido_em: "2027-01-10T15:00:00Z" },
    { acao: "issue", sucesso: true, ambiente: "producao", ocorrido_em: "2027-01-11T15:00:00Z" },
    { acao: "cancel", sucesso: true, ambiente: "producao", ocorrido_em: "2027-01-12T15:00:00Z" },
    { acao: "issue", sucesso: false, ambiente: "producao", ocorrido_em: "2027-01-13T15:00:00Z" },
    { acao: "issue", sucesso: true, ambiente: "sandbox", ocorrido_em: "2027-01-14T15:00:00Z" },
    { acao: "issue", sucesso: true, ambiente: "producao", ocorrido_em: "2027-02-02T15:00:00Z" },
  ];
  assert.deepEqual(resumirConsumo(l, "2027-01"), { emissoes: 2, cancelamentos: 1, falhas: 1, processamentos: 4, valorCentavos: 124 });
});

// Casos extras (além dos do plano).
test("cancelamento que falhou conta em falhas, não em cancelamentos", () => {
  const l = [
    { acao: "cancel", sucesso: false, ambiente: "producao", ocorrido_em: "2027-01-10T15:00:00Z" },
    { acao: "cancel", sucesso: true, ambiente: "producao", ocorrido_em: "2027-01-11T15:00:00Z" },
  ];
  assert.deepEqual(resumirConsumo(l, "2027-01"), { emissoes: 0, cancelamentos: 1, falhas: 1, processamentos: 2, valorCentavos: 62 });
});
test("lançamento das 23h50 de 31/01 em Brasília entra em janeiro, o das 00h10 de 01/02 entra em fevereiro", () => {
  const l = [
    { acao: "issue", sucesso: true, ambiente: "producao", ocorrido_em: "2027-02-01T02:50:00Z" },
    { acao: "issue", sucesso: true, ambiente: "producao", ocorrido_em: "2027-02-01T03:10:00Z" },
  ];
  assert.equal(resumirConsumo(l, "2027-01").emissoes, 1);
  assert.equal(resumirConsumo(l, "2027-02").emissoes, 1);
});
test("lista vazia resulta em tudo zero", () => {
  assert.deepEqual(resumirConsumo([], "2027-01"), { emissoes: 0, cancelamentos: 0, falhas: 0, processamentos: 0, valorCentavos: 0 });
});
test("timestamp inválido lança erro em vez de devolver data errada", () => {
  assert.throws(() => mesBrasilia("não é data"), RangeError);
  assert.throws(() => dataBrasilia(""), RangeError);
});

// R21: o que é de sandbox nunca entra no consumo mostrado ao profissional.
test("consumoDosMeses: um item por mês com lançamento de produção, mais o mês atual, do mais novo ao mais antigo", () => {
  const l = [
    { acao: "issue", sucesso: true, ambiente: "producao", ocorrido_em: "2026-11-20T15:00:00Z" },
    { acao: "cancel", sucesso: true, ambiente: "producao", ocorrido_em: "2027-01-12T15:00:00Z" },
    { acao: "issue", sucesso: false, ambiente: "producao", ocorrido_em: "2027-01-13T15:00:00Z" },
  ];
  assert.deepEqual(consumoDosMeses(l, "2027-02"), [
    { mes: "2027-02", emissoes: 0, cancelamentos: 0, falhas: 0, processamentos: 0, valorCentavos: 0 },
    { mes: "2027-01", emissoes: 0, cancelamentos: 1, falhas: 1, processamentos: 2, valorCentavos: 62 },
    { mes: "2026-11", emissoes: 1, cancelamentos: 0, falhas: 0, processamentos: 1, valorCentavos: 31 },
  ]);
});
test("consumoDosMeses: lançamento de sandbox não cria mês nem entra no total (nem o com erro)", () => {
  const l = [
    { acao: "issue", sucesso: true, ambiente: "sandbox", ocorrido_em: "2026-10-05T15:00:00Z" },
    { acao: "issue", sucesso: false, ambiente: "sandbox", ocorrido_em: "2027-02-03T15:00:00Z" },
    { acao: "cancel", sucesso: true, ambiente: "sandbox", ocorrido_em: "2027-02-04T15:00:00Z" },
    { acao: "issue", sucesso: true, ambiente: "producao", ocorrido_em: "2027-02-05T15:00:00Z" },
  ];
  assert.deepEqual(consumoDosMeses(l, "2027-02"), [
    { mes: "2027-02", emissoes: 1, cancelamentos: 0, falhas: 0, processamentos: 1, valorCentavos: 31 },
  ]);
  assert.deepEqual(consumoDosMeses(l.slice(0, 3), "2027-02"), [
    { mes: "2027-02", emissoes: 0, cancelamentos: 0, falhas: 0, processamentos: 0, valorCentavos: 0 },
  ]);
});
test("consumoDosMeses: lista vazia devolve só o mês atual, zerado", () => {
  assert.deepEqual(consumoDosMeses([], "2027-02"), [
    { mes: "2027-02", emissoes: 0, cancelamentos: 0, falhas: 0, processamentos: 0, valorCentavos: 0 },
  ]);
});
