import test from "node:test";
import assert from "node:assert/strict";
import { statusCiencia, rotuloMetodo, rotuloDeclarante } from "./ciencia-privacidade.js";

const reg = (o) => ({ versao_texto: "2026-12-28", metodo: "link", declarante: "proprio", nome_declarante: null, registrado_em: "2027-01-10T12:00:00Z", ...o });

test("sem registros: pendente", () => {
  assert.deepEqual(statusCiencia([], "2026-12-28"), { estado: "pendente", ultima: null });
  assert.deepEqual(statusCiencia(null, "2026-12-28"), { estado: "pendente", ultima: null });
});

test("ultimo registro na versao atual: ciente", () => {
  const r = reg({});
  assert.equal(statusCiencia([r], "2026-12-28").estado, "ciente");
});

test("ultimo registro em versao antiga: versao_anterior", () => {
  assert.equal(statusCiencia([reg({ versao_texto: "2026-01-01" })], "2026-12-28").estado, "versao_anterior");
});

test("usa o registro mais recente independente da ordem", () => {
  const antigo = reg({ versao_texto: "2026-01-01", registrado_em: "2027-01-01T00:00:00Z" });
  const novo = reg({ registrado_em: "2027-02-01T00:00:00Z", metodo: "manual" });
  const s = statusCiencia([novo, antigo], "2026-12-28");
  assert.equal(s.estado, "ciente");
  assert.equal(s.ultima.metodo, "manual");
  assert.equal(statusCiencia([antigo, novo], "2026-12-28").ultima.metodo, "manual");
});

test("rotulos", () => {
  assert.equal(rotuloMetodo("link"), "pelo link do paciente");
  assert.equal(rotuloMetodo("manual"), "registrada pela profissional");
  assert.equal(rotuloDeclarante({ declarante: "proprio" }), "o próprio paciente");
  assert.equal(rotuloDeclarante({ declarante: "responsavel", nome_declarante: "Fulana" }), "responsável legal: Fulana");
});
