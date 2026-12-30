import { test } from "node:test";
import assert from "node:assert/strict";

process.env.ASAAS_API_KEY = "chave-ficticia";
const { hojeISO } = await import("./periodo-agenda.js");
const { criarCheckoutRecorrenteAsaas, cancelarCheckoutAsaas, erroAsaasJaEncerrado, erroAsaasJaPago } = await import("./asaas.js");

function stubFetch(resposta) {
  const chamadas = [];
  globalThis.fetch = async (url, options) => {
    chamadas.push({ url, options });
    return { ok: true, status: 200, json: async () => resposta };
  };
  return chamadas;
}

test("criarCheckoutRecorrenteAsaas envia o checkout recorrente e devolve id e link", async () => {
  const chamadas = stubFetch({ id: "chk_123", link: "https://asaas.example/checkout/chk_123" });
  const nomeLongo = "N".repeat(50);
  const descLonga = "D".repeat(200);
  const resultado = await criarCheckoutRecorrenteAsaas({
    value: 49.9,
    nomeItem: nomeLongo,
    descricao: descLonga,
    urlSucesso: "https://app.example/ok",
    urlCancelado: "https://app.example/cancelado",
    urlExpirado: "https://app.example/expirado",
    referencia: "usuario-1",
  });

  assert.deepEqual(resultado, { id: "chk_123", link: "https://asaas.example/checkout/chk_123" });
  assert.equal(chamadas.length, 1);
  assert.match(chamadas[0].url, /\/checkouts$/);
  assert.equal(chamadas[0].options.method, "POST");

  const corpo = JSON.parse(chamadas[0].options.body);
  assert.deepEqual(corpo.billingTypes, ["CREDIT_CARD"]);
  assert.deepEqual(corpo.chargeTypes, ["RECURRENT"]);
  assert.equal("customer" in corpo, false);
  assert.equal(corpo.minutesToExpire, 60);
  assert.equal(corpo.subscription.cycle, "MONTHLY");
  assert.equal(corpo.subscription.nextDueDate, hojeISO());
  assert.equal(corpo.items[0].value, 49.9);
  assert.equal(corpo.items[0].quantity, 1);
  assert.equal(corpo.items[0].name.length, 30);
  assert.equal(corpo.items[0].description.length, 150);
  assert.equal(corpo.externalReference, "usuario-1");
  assert.deepEqual(corpo.callback, {
    successUrl: "https://app.example/ok",
    cancelUrl: "https://app.example/cancelado",
    expiredUrl: "https://app.example/expirado",
  });
  assert.equal("customerData" in corpo, false);
  assert.equal("imageBase64" in corpo.items[0], false);
});

test("cancelarCheckoutAsaas chama POST /checkouts/{id}/cancel", async () => {
  const chamadas = stubFetch({});
  await cancelarCheckoutAsaas("chk_123");
  assert.equal(chamadas.length, 1);
  assert.match(chamadas[0].url, /\/checkouts\/chk_123\/cancel$/);
  assert.equal(chamadas[0].options.method, "POST");
});

test("erro do Asaas carrega o status HTTP e erroAsaasJaEncerrado reconhece nao encontrado", async () => {
  globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({ errors: [{ description: "x" }] }) });
  const erro = await cancelarCheckoutAsaas("chk_fake").catch((e) => e);
  assert.equal(erro.status, 404);
  assert.equal(erroAsaasJaEncerrado(erro), true);
  assert.equal(erroAsaasJaEncerrado(Object.assign(new Error("Falha interna"), { status: 500 })), false);
  assert.equal(erroAsaasJaEncerrado(new Error("Assinatura já cancelada")), true);
});

test("recusas de cancelamento nao contam como ja encerrado", () => {
  for (const msg of ["Este checkout não pode ser cancelado.", "A assinatura não pode ser removida no momento.", "Checkout expirado para alteração"]) {
    assert.equal(erroAsaasJaEncerrado(new Error(msg)), false, msg);
  }
  for (const msg of ["Checkout não encontrado", "Assinatura já foi cancelada", "Checkout já expirou", "Assinatura já removida"]) {
    assert.equal(erroAsaasJaEncerrado(new Error(msg)), msg === "Checkout já expirou" ? false : true, msg);
  }
  assert.equal(erroAsaasJaPago(new Error("Este checkout já foi pago.")), true);
  assert.equal(erroAsaasJaPago(new Error("Este checkout não pode ser cancelado.")), false);
});
