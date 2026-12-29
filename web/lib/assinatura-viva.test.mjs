import test from "node:test";
import assert from "node:assert/strict";
import { temAssinaturaViva } from "./assinatura-viva.js";

test("viva so com id e status diferente de vazio/cancelada", () => {
  assert.equal(temAssinaturaViva({ asaas_subscription_id: "sub_fake1", assinatura_status: "ativa" }), true);
  assert.equal(temAssinaturaViva({ asaas_subscription_id: "sub_fake1", assinatura_status: "inadimplente" }), true);
  assert.equal(temAssinaturaViva({ asaas_subscription_id: "sub_fake1", assinatura_status: null }), false);
  assert.equal(temAssinaturaViva({ asaas_subscription_id: "sub_fake1", assinatura_status: "cancelada" }), false);
  assert.equal(temAssinaturaViva({ asaas_subscription_id: null, assinatura_status: "ativa" }), false);
  assert.equal(temAssinaturaViva({}), false);
});
