import test from "node:test";
import assert from "node:assert/strict";
import { emissorAtivoNoAmbiente } from "./emissor.js";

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
