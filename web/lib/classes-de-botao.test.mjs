// Uma classe "btn-*" sem definição não dá erro nenhum: o botão só aparece como
// texto solto. Confere que toda classe usada nas telas existe no CSS.
// Rodar com: node --test "lib/**/*.test.mjs"
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const definidas = new Set(
  [...readFileSync(path.join(RAIZ, "app", "globals.css"), "utf8").matchAll(/\.(btn-[a-z]+)/g)].map((m) => m[1]),
);

test("toda classe btn-* usada nas telas está definida no globals.css", () => {
  const semDefinicao = [];
  for (const pasta of ["app", "components"]) {
    for (const arquivo of readdirSync(path.join(RAIZ, pasta), { recursive: true })) {
      if (!/\.jsx?$/.test(arquivo)) continue;
      const texto = readFileSync(path.join(RAIZ, pasta, arquivo), "utf8");
      for (const [classe] of texto.matchAll(/(?<![\w-])btn-[a-z]+/g)) {
        if (!definidas.has(classe)) semDefinicao.push(`${pasta}/${arquivo.replaceAll("\\", "/")}: ${classe}`);
      }
    }
  }
  assert.deepEqual(semDefinicao, []);
});
