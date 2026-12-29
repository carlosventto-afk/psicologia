import test from "node:test";
import assert from "node:assert/strict";
import { SUBOPERADORES, RETENCAO, VERSAO_TEXTO } from "./privacidade-conteudo.js";

test("todo suboperador tem nome, pais, finalidade e dados", () => {
  assert.ok(SUBOPERADORES.length > 0);
  for (const s of SUBOPERADORES) {
    for (const campo of ["nome", "pais", "finalidade", "dados"]) {
      assert.equal(typeof s[campo], "string", `${s.nome}: ${campo}`);
      assert.ok(s[campo].trim().length > 0, `${s.nome}: ${campo} vazio`);
    }
  }
});

test("Gemini (Estados Unidos) e Supabase estao listados", () => {
  const gemini = SUBOPERADORES.find((s) => s.nome.includes("Gemini"));
  assert.ok(gemini, "Gemini ausente");
  assert.equal(gemini.pais, "Estados Unidos");
  assert.ok(SUBOPERADORES.some((s) => s.nome.includes("Supabase")));
});

test("nomes de suboperadores nao se repetem", () => {
  const nomes = SUBOPERADORES.map((s) => s.nome);
  assert.equal(new Set(nomes).size, nomes.length);
});

test("retencao e versao do texto", () => {
  assert.deepEqual(RETENCAO, { chatDias: 30, auditoriaDias: 90 });
  assert.match(VERSAO_TEXTO, /^\d{4}-\d{2}-\d{2}$/);
});
