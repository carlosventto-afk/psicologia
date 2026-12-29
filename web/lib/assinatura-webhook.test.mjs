import test from "node:test";
import assert from "node:assert/strict";
import { chavesDeBusca, atualizacaoPorEvento } from "./assinatura-webhook.js";

const agora = new Date("2030-01-15T12:00:00.000Z");
const usuarioBase = {
  plano_pago: null,
  plano_pretendido: null,
  plano_pretendido_a_partir_de: null,
  asaas_subscription_id: null,
};

test("chavesDeBusca extrai as tres chaves", () => {
  const r = chavesDeBusca({
    payment: { subscription: "sub_fake1", customer: "cus_fake1" },
    checkout: { id: "chk_fake1" },
  });
  assert.deepEqual(r, { subscription: "sub_fake1", customer: "cus_fake1", checkout: "chk_fake1" });
});

test("chavesDeBusca devolve null nas ausentes", () => {
  assert.deepEqual(chavesDeBusca({ event: "X" }), { subscription: null, customer: null, checkout: null });
  assert.deepEqual(chavesDeBusca({ subscription: { id: "sub_fake2" } }), {
    subscription: "sub_fake2",
    customer: null,
    checkout: null,
  });
});

test("pagamento confirmado libera plano pretendido sem data", () => {
  const evento = {
    event: "PAYMENT_CONFIRMED",
    payment: { subscription: "sub_fake1", billingType: "CREDIT_CARD" },
  };
  const r = atualizacaoPorEvento(evento, { ...usuarioBase, plano_pretendido: "gestao" }, agora);
  assert.equal(r.plano, "gestao");
  assert.equal(r.plano_pago, "gestao");
  assert.equal(r.plano_pretendido, null);
  assert.equal(r.plano_pretendido_a_partir_de, null);
  assert.equal(r.assinatura_status, "ativa");
  assert.equal(r.assinatura_vencida_em, null);
  assert.equal(r.teste_plano, null);
  assert.equal(r.teste_expira_em, null);
  assert.equal(r.teste_aviso_enviado_em, null);
  assert.equal(r.asaas_subscription_id, "sub_fake1");
  assert.equal(r.asaas_checkout_id, null);
  assert.equal(r.assinatura_forma_pagamento, "CREDIT_CARD");
});

test("pendencia com data futura nao e liberada", () => {
  const evento = { event: "PAYMENT_RECEIVED", payment: { subscription: "sub_fake1" } };
  const r = atualizacaoPorEvento(
    evento,
    { ...usuarioBase, plano_pago: "basico", plano_pretendido: "gestao", plano_pretendido_a_partir_de: "2031-01-01T00:00:00Z" },
    agora,
  );
  assert.equal(r.plano, "basico");
  assert.equal(r.plano_pago, undefined);
});

test("confirmacao sem pendencia sincroniza so o plano", () => {
  const evento = { event: "PAYMENT_CONFIRMED", payment: { subscription: "sub_fake1" } };
  const r = atualizacaoPorEvento(evento, { ...usuarioBase, plano_pago: "basico", asaas_subscription_id: "sub_fake1" }, agora);
  assert.equal(r.plano, "basico");
  assert.equal(r.plano_pago, undefined);
  assert.equal(r.asaas_subscription_id, undefined);
  assert.equal(r.assinatura_status, "ativa");
});

test("PAYMENT_OVERDUE marca inadimplente", () => {
  const r = atualizacaoPorEvento({ event: "PAYMENT_OVERDUE", payment: {} }, usuarioBase, agora);
  assert.deepEqual(r, { assinatura_status: "inadimplente", assinatura_vencida_em: agora.toISOString() });
});

test("CHECKOUT_EXPIRED limpa pendencia se nao ha assinatura", () => {
  const r = atualizacaoPorEvento({ event: "CHECKOUT_EXPIRED", checkout: { id: "chk_fake1" } }, usuarioBase, agora);
  assert.deepEqual(r, { asaas_checkout_id: null, plano_pretendido: null, plano_pretendido_a_partir_de: null });
  const c = atualizacaoPorEvento({ event: "CHECKOUT_CANCELED", checkout: { id: "chk_fake1" } }, usuarioBase, agora);
  assert.deepEqual(c, r);
});

test("CHECKOUT_EXPIRED com assinatura existente devolve null", () => {
  const u = { ...usuarioBase, asaas_subscription_id: "sub_fake1", plano_pretendido: "gestao" };
  assert.equal(atualizacaoPorEvento({ event: "CHECKOUT_EXPIRED", checkout: { id: "c" } }, u, agora), null);
  assert.equal(atualizacaoPorEvento({ event: "CHECKOUT_CANCELED", checkout: { id: "c" } }, u, agora), null);
});

test("CHECKOUT_PAID e SUBSCRIPTION_CREATED gravam assinatura quando ausente", () => {
  const pago = atualizacaoPorEvento(
    { event: "CHECKOUT_PAID", checkout: { id: "chk_fake1", subscription: "sub_fake3" } },
    usuarioBase,
    agora,
  );
  assert.deepEqual(pago, { asaas_subscription_id: "sub_fake3" });
  const criada = atualizacaoPorEvento(
    { event: "SUBSCRIPTION_CREATED", subscription: { id: "sub_fake4" } },
    usuarioBase,
    agora,
  );
  assert.deepEqual(criada, { asaas_subscription_id: "sub_fake4" });
});

test("SUBSCRIPTION_CREATED sem id ou com assinatura ja gravada devolve null", () => {
  assert.equal(atualizacaoPorEvento({ event: "SUBSCRIPTION_CREATED", subscription: {} }, usuarioBase, agora), null);
  assert.equal(
    atualizacaoPorEvento(
      { event: "SUBSCRIPTION_CREATED", subscription: { id: "sub_fake4" } },
      { ...usuarioBase, asaas_subscription_id: "sub_fake1" },
      agora,
    ),
    null,
  );
});

test("evento desconhecido devolve null", () => {
  assert.equal(atualizacaoPorEvento({ event: "OUTRO" }, usuarioBase, agora), null);
});
