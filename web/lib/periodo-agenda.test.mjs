// "Hoje" é o dia em Brasília: o servidor roda em UTC, 3 horas à frente.
// Rodar com: node --test "lib/**/*.test.mjs"
import test from "node:test";
import assert from "node:assert/strict";
import { hojeISO } from "./periodo-agenda.js";

test("hojeISO: às 21h30 em Brasília ainda é o mesmo dia", () => {
  assert.equal(hojeISO(new Date("2026-12-04T00:30:00Z")), "2026-12-03");
});

test("hojeISO: o dia vira à meia-noite de Brasília", () => {
  assert.equal(hojeISO(new Date("2026-12-04T02:59:59Z")), "2026-12-03");
  assert.equal(hojeISO(new Date("2026-12-04T03:00:00Z")), "2026-12-04");
});

test("hojeISO: na noite de 31 de dezembro o ano ainda não virou", () => {
  assert.equal(hojeISO(new Date("2027-01-01T01:00:00Z")), "2026-12-31");
});

test("hojeISO: sem argumento usa o momento atual", () => {
  const antes = hojeISO(new Date());
  const agora = hojeISO();
  assert.match(agora, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(agora === antes || agora === hojeISO(new Date()));
});

// O atalho abaixo devolve o dia em UTC: depois das 21h em Brasília, é amanhã.
test("nenhum código calcula o dia de hoje pelo relógio UTC", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const path = (await import("node:path")).default;
  const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const culpados = [];
  for (const pasta of ["app", "components", "lib"]) {
    for (const arquivo of readdirSync(path.join(raiz, pasta), { recursive: true })) {
      if (!/\.(js|jsx|mjs)$/.test(arquivo) || /\.test\.mjs$/.test(arquivo)) continue;
      const texto = readFileSync(path.join(raiz, pasta, arquivo), "utf8");
      if (/new Date\(\)\s*\.toISOString\(\)\s*\.(slice|split|substring)/.test(texto)) {
        culpados.push(`${pasta}/${arquivo.replaceAll("\\", "/")}`);
      }
    }
  }
  assert.deepEqual(culpados.sort(), [], "use hojeISO() de lib/periodo-agenda.js");
});

// O banco também roda em UTC: current_date numa migration traz o mesmo defeito.
test("migrations novas não calculam o dia de hoje pelo relógio UTC", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const pasta = new URL("../../supabase/migrations/", import.meta.url);
  const culpadas = readdirSync(pasta)
    .filter((nome) => nome >= "20261204000002") // as anteriores já foram aplicadas
    .filter((nome) => {
      const sql = readFileSync(new URL(nome, pasta), "utf8").replace(/--.*$/gm, "");
      return /\bcurrent_date\b|now\(\)\s*::\s*date/i.test(sql);
    });
  assert.deepEqual(culpadas, [], "use (now() at time zone 'America/Sao_Paulo')::date");
});
