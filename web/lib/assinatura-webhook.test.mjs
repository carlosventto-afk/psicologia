import test from "node:test";
import assert from "node:assert/strict";
import { chavesDeBusca, atualizacaoPorEvento, localizarUsuario } from "./assinatura-webhook.js";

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

test("forma de pagamento fora da lista nao e gravada", () => {
  const r = atualizacaoPorEvento(
    { event: "PAYMENT_CONFIRMED", payment: { subscription: "sub_fake1", billingType: "DEBIT_CARD" } },
    usuarioBase,
    agora,
  );
  assert.equal("assinatura_forma_pagamento" in r, false);
  const ok = atualizacaoPorEvento(
    { event: "PAYMENT_CONFIRMED", payment: { subscription: "sub_fake1", billingType: "PIX" } },
    usuarioBase,
    agora,
  );
  assert.equal(ok.assinatura_forma_pagamento, "PIX");
});

test("CHECKOUT_PAID resolve a assinatura por payment.subscription", () => {
  const r = atualizacaoPorEvento(
    { event: "CHECKOUT_PAID", payment: { subscription: "sub_fake5" } },
    usuarioBase,
    agora,
  );
  assert.deepEqual(r, { asaas_subscription_id: "sub_fake5" });
});

// Admin falso: registra as consultas e responde conforme a coluna do eq().
function adminFalso(linhas) {
  const consultas = [];
  return {
    consultas,
    from() {
      const q = { filtros: [] };
      const b = {
        select: () => b,
        eq: (col, val) => (q.filtros.push(["eq", col, val]), b),
        is: (col, val) => (q.filtros.push(["is", col, val]), b),
        not: (col, op, val) => (q.filtros.push(["not", col, op, val]), b),
        maybeSingle: async () => {
          consultas.push(q.filtros);
          const col = q.filtros[0][1];
          return { data: linhas[col]?.[q.filtros[0][2]] ?? null, error: null };
        },
      };
      return b;
    },
  };
}

test("localizarUsuario tenta assinatura, depois checkout, depois customer", async () => {
  const admin = adminFalso({ asaas_customer_id: { cus_fake1: { id: "u1" } } });
  const u = await localizarUsuario(admin, { subscription: "sub_fake1", checkout: "chk_fake1", customer: "cus_fake1" });
  assert.equal(u.id, "u1");
  assert.deepEqual(
    admin.consultas.map((f) => f[0][1]),
    ["asaas_subscription_id", "asaas_checkout_id", "asaas_customer_id"],
  );
});

test("localizarUsuario por customer exige sem assinatura e com checkout", async () => {
  const admin = adminFalso({ asaas_customer_id: { cus_fake1: { id: "u1" } } });
  await localizarUsuario(admin, { subscription: null, checkout: null, customer: "cus_fake1" });
  assert.deepEqual(admin.consultas[0].slice(1), [
    ["is", "asaas_subscription_id", null],
    ["not", "asaas_checkout_id", "is", null],
  ]);
});

test("localizarUsuario para na primeira chave que casa", async () => {
  const admin = adminFalso({ asaas_subscription_id: { sub_fake1: { id: "u2" } } });
  const u = await localizarUsuario(admin, { subscription: "sub_fake1", checkout: "chk_fake1", customer: "cus_fake1" });
  assert.equal(u.id, "u2");
  assert.equal(admin.consultas.length, 1);
});

test("localizarUsuario devolve null quando nada casa ou sem chaves", async () => {
  const admin = adminFalso({});
  assert.equal(await localizarUsuario(admin, { subscription: "a", checkout: "b", customer: "c" }), null);
  assert.equal(admin.consultas.length, 3);
  const vazio = adminFalso({});
  assert.equal(await localizarUsuario(vazio, { subscription: null, checkout: null, customer: null }), null);
  assert.equal(vazio.consultas.length, 0);
});
