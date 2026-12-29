// web/lib/asaas.js
import { hojeISO } from "./periodo-agenda.js";

const ASAAS_API_URL = process.env.ASAAS_API_URL || "https://api.asaas.com/v3";

function headers() {
  return {
    "Content-Type": "application/json",
    access_token: process.env.ASAAS_API_KEY,
  };
}

async function asaasFetch(path, options = {}) {
  const resposta = await fetch(`${ASAAS_API_URL}${path}`, {
    ...options,
    headers: { ...headers(), ...options.headers },
  });
  const dados = await resposta.json();
  if (!resposta.ok) {
    const erro = new Error(dados.errors?.[0]?.description || `Erro na API do Asaas (${resposta.status})`);
    erro.status = resposta.status;
    throw erro;
  }
  return dados;
}

export async function criarClienteAsaas({ nome, cpf }) {
  return asaasFetch("/customers", {
    method: "POST",
    body: JSON.stringify({ name: nome, cpfCnpj: String(cpf ?? "").replace(/\D/g, "") }),
  });
}

export async function criarAssinaturaAsaas({ customerId, value, description }) {
  return asaasFetch("/subscriptions", {
    method: "POST",
    body: JSON.stringify({
      customer: customerId,
      billingType: "UNDEFINED",
      cycle: "MONTHLY",
      value,
      description,
      nextDueDate: hojeISO(),
    }),
  });
}

export async function buscarAssinaturaAsaas(subscriptionId) {
  return asaasFetch(`/subscriptions/${subscriptionId}`);
}

// A resposta de POST /subscriptions não traz o link de checkout (não existe
// campo `invoiceUrl` na subscription em si) -- o link fica no primeiro
// payment gerado pra assinatura, obtido via GET /subscriptions/{id}/payments.
// Verificado com uma chamada real (subscription + payments) contra a API de
// produção do Asaas.
export async function buscarPrimeiroPagamentoAssinatura(subscriptionId) {
  const resposta = await asaasFetch(`/subscriptions/${subscriptionId}/payments`);
  return resposta.data?.[0] ?? null;
}

export async function atualizarAssinaturaAsaas(subscriptionId, { value }) {
  return asaasFetch(`/subscriptions/${subscriptionId}`, {
    method: "PUT",
    body: JSON.stringify({ value }),
  });
}

export async function cancelarAssinaturaAsaas(subscriptionId) {
  return asaasFetch(`/subscriptions/${subscriptionId}`, { method: "DELETE" });
}

// NAO VERIFICADO contra a API real (Task 1 bloqueada): formato do corpo do
// checkout segundo a documentacao do Asaas. Se a verificacao mostrar outro
// formato para nextDueDate ou items, ajustar so este helper.
function montarAssinaturaEItensCheckout({ value, nomeItem, descricao }) {
  return {
    subscription: { cycle: "MONTHLY", nextDueDate: `${hojeISO()} 00:00:00` },
    items: [
      {
        name: String(nomeItem ?? "").slice(0, 30),
        description: String(descricao ?? "").slice(0, 150),
        quantity: 1,
        value,
      },
    ],
  };
}

export async function criarCheckoutRecorrenteAsaas({
  customerId,
  value,
  nomeItem,
  descricao,
  urlSucesso,
  urlCancelado,
  urlExpirado,
  referencia,
}) {
  const resposta = await asaasFetch("/checkouts", {
    method: "POST",
    body: JSON.stringify({
      billingTypes: ["CREDIT_CARD"],
      chargeTypes: ["RECURRENT"],
      minutesToExpire: 60,
      callback: { successUrl: urlSucesso, cancelUrl: urlCancelado, expiredUrl: urlExpirado },
      customer: customerId,
      externalReference: referencia,
      ...montarAssinaturaEItensCheckout({ value, nomeItem, descricao }),
    }),
  });
  return { id: resposta.id, link: resposta.link };
}

export async function cancelarCheckoutAsaas(checkoutId) {
  await asaasFetch(`/checkouts/${checkoutId}/cancel`, { method: "POST" });
}

// Cancelar algo que o Asaas ja nao tem (404) ou que ja foi encerrado nao e' falha:
// o objetivo (nao sobrar nada aberto) ja esta cumprido. Recusas como "nao pode ser
// cancelado" NAO entram aqui.
export function erroAsaasJaEncerrado(err) {
  if (err?.status === 404) return true;
  return /n[ãa]o encontrad|j[áa] (foi )?(cancelad|removid|expirad)/i.test(String(err?.message ?? ""));
}

// Checkout/assinatura que ja foi pago: nao da para cancelar, o webhook vai tratar.
export function erroAsaasJaPago(err) {
  return /j[áa] (foi )?pag|est[áa] pag|pagamento (j[áa] )?(foi )?(realizado|confirmado|efetuado)/i.test(
    String(err?.message ?? ""),
  );
}
