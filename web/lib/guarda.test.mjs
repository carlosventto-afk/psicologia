import test from "node:test";
import assert from "node:assert/strict";
import { PRAZO_GUARDA_ANOS, situacaoGuarda, montarExportacao } from "./guarda.js";

const hoje = new Date("2027-06-15T12:00:00Z");
const anosAtras = (n, extraDias = 0) => {
  const d = new Date(hoje);
  d.setUTCFullYear(d.getUTCFullYear() - n);
  d.setUTCDate(d.getUTCDate() - extraDias);
  return d.toISOString();
};

test("prazo padrao e 20 anos", () => assert.equal(PRAZO_GUARDA_ANOS, 20));

test("sem conteudo clinico: livre", () => {
  assert.deepEqual(situacaoGuarda({ temConteudoClinico: false, ativo: true, ultimoRegistro: anosAtras(0), hoje }), { estado: "livre", liberaEm: null });
});

test("19 anos: em guarda, com data de liberacao", () => {
  const s = situacaoGuarda({ temConteudoClinico: true, ativo: false, ultimoRegistro: anosAtras(19), hoje });
  assert.equal(s.estado, "em_guarda");
  assert.equal(s.liberaEm.toISOString().slice(0, 10), "2028-06-15");
});

test("21 anos e ativo: vencido_ativo", () => {
  assert.equal(situacaoGuarda({ temConteudoClinico: true, ativo: true, ultimoRegistro: anosAtras(21), hoje }).estado, "vencido_ativo");
});

test("21 anos e desativado: anonimizavel", () => {
  assert.equal(situacaoGuarda({ temConteudoClinico: true, ativo: false, ultimoRegistro: anosAtras(21), hoje }).estado, "anonimizavel");
});

test("exatamente 20 anos: anonimizavel; um dia antes: em guarda", () => {
  assert.equal(situacaoGuarda({ temConteudoClinico: true, ativo: false, ultimoRegistro: anosAtras(20), hoje }).estado, "anonimizavel");
  assert.equal(situacaoGuarda({ temConteudoClinico: true, ativo: false, ultimoRegistro: anosAtras(20, -1), hoje }).estado, "em_guarda");
});

test("montarExportacao remove owner em todos os niveis e preserva o resto", () => {
  const r = montarExportacao({
    paciente: { id: 1, nome: "Fulana", owner: "u1" },
    sessoes: [{ id: 2, anotacoes: "x", owner: "u1" }],
    anamnese: { queixa_inicial: "q", owner: "u1", retornos: [{ observacao: "o", owner: "u1" }] },
  });
  assert.equal(JSON.stringify(r).includes("owner"), false);
  assert.equal(r.paciente.nome, "Fulana");
  assert.equal(r.sessoes[0].anotacoes, "x");
  assert.equal(r.anamnese.retornos[0].observacao, "o");
});
