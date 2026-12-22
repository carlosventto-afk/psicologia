import test from "node:test";
import assert from "node:assert/strict";
import { interpretarStatusMessage } from "./erros.js";

test("31: procuração, reenviável, trava o emissor", () => {
  const r = interpretarStatusMessage("ISSUE_ERROR_31: Procuração não concedida ou expirada. Verifique o status da procuração deste emitente.");
  assert.deepEqual([r.codigo, r.quem, r.escopo, r.reenviavel], ["31", "profissional", "emissor", true]);
});
test("32: caixa postal da PsiAgente trava a plataforma", () => {
  const r = interpretarStatusMessage("ISSUE_ERROR_32: O procurador possui mensagens de leitura obrigatórias pendentes na Receita Federal");
  assert.deepEqual([r.quem, r.escopo, r.reenviavel], ["psiagente", "plataforma", true]);
});
test("50: CPF do pagador é definitivo e só do recibo", () => {
  const r = interpretarStatusMessage("ISSUE_ERROR_50: O pagador é inválido ou seu CPF não existe na base de dados da Receita Federal");
  assert.deepEqual([r.escopo, r.reenviavel, r.quem], ["recibo", false, "profissional"]);
});
test("60: prazo de cancelamento é definitivo", () => {
  assert.equal(interpretarStatusMessage("ISSUE_ERROR_60: O prazo para cancelar").reenviavel, false);
});
test("texto desconhecido não quebra e vai para a Rebots", () => {
  const r = interpretarStatusMessage("algo novo");
  assert.deepEqual([r.codigo, r.quem, r.reenviavel], [null, "rebots", false]);
  assert.match(r.mensagem, /algo novo/);
});
test("os 12 códigos reenviáveis são exatamente os da documentação", () => {
  const reenv = [30,31,32,35,39,40,42,43,44,45,46,50,51,52,53,54,55,56,60]
    .filter((n) => interpretarStatusMessage(`ISSUE_ERROR_${n}: x`).reenviavel);
  assert.deepEqual(reenv, [31,32,35,39,40,42,43,44,45,54,55,56]);
});
