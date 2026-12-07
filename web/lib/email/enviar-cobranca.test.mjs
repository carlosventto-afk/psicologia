import test from "node:test";
import assert from "node:assert/strict";
import { enviarEmailCobranca } from "./enviar-cobranca.js";

// Dados fictícios e provedor falso: nenhum teste chama a rede.
const email = {
  from: '"Ana via PsiAgente" <no-reply@psiagente.com.br>',
  to: "resp@example.invalid",
  replyTo: "ana@example.invalid",
  subject: "Pagamento em aberto - Ana",
  html: "<p>oi</p>",
  text: "oi",
};
const resposta = (status, corpo = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => corpo,
  text: async () => JSON.stringify(corpo),
});
function provedor(...respostas) {
  const chamadas = [];
  const fetchImpl = async (url, init) => {
    chamadas.push({ url, init, corpo: JSON.parse(init.body) });
    const proxima = respostas.shift();
    if (proxima instanceof Error) throw proxima;
    return proxima;
  };
  return { fetchImpl, chamadas };
}
const opcoes = (fetchImpl, extra = {}) => ({
  fetchImpl,
  apiUrl: "http://provedor-falso.invalid/emails",
  apiKey: "chave-falsa",
  esperar: async () => {},
  ...extra,
});

test("envia com o corpo e o cabeçalho esperados", async () => {
  const { fetchImpl, chamadas } = provedor(resposta(200, { id: "abc" }));
  const r = await enviarEmailCobranca(email, opcoes(fetchImpl));
  assert.deepEqual(r, { ok: true, id: "abc" });
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].url, "http://provedor-falso.invalid/emails");
  assert.equal(chamadas[0].init.method, "POST");
  assert.equal(chamadas[0].init.headers.Authorization, "Bearer chave-falsa");
  assert.equal(chamadas[0].init.headers["Content-Type"], "application/json");
  assert.deepEqual(chamadas[0].corpo, {
    from: email.from,
    to: ["resp@example.invalid"],
    subject: email.subject,
    html: "<p>oi</p>",
    text: "oi",
    reply_to: "ana@example.invalid",
  });
});

test("sem endereço de resposta, o campo nem vai", async () => {
  const { fetchImpl, chamadas } = provedor(resposta(200, { id: "abc" }));
  await enviarEmailCobranca({ ...email, replyTo: null }, opcoes(fetchImpl));
  assert.equal("reply_to" in chamadas[0].corpo, false);
});

test("429 uma vez: espera 1 segundo e tenta de novo", async () => {
  const esperas = [];
  const { fetchImpl, chamadas } = provedor(resposta(429), resposta(200, { id: "x1" }));
  const r = await enviarEmailCobranca(email, opcoes(fetchImpl, { esperar: async (ms) => esperas.push(ms) }));
  assert.deepEqual(r, { ok: true, id: "x1" });
  assert.equal(chamadas.length, 2);
  assert.deepEqual(esperas, [1000]);
});

test("429 duas vezes: desiste depois de uma repetição", async () => {
  const { fetchImpl, chamadas } = provedor(resposta(429), resposta(429));
  const r = await enviarEmailCobranca(email, opcoes(fetchImpl));
  assert.equal(r.ok, false);
  assert.equal(r.status, 429);
  assert.equal(chamadas.length, 2);
});

test("erro do provedor não é repetido", async () => {
  const { fetchImpl, chamadas } = provedor(resposta(500, { message: "falha interna" }));
  const r = await enviarEmailCobranca(email, opcoes(fetchImpl));
  assert.equal(r.ok, false);
  assert.equal(r.status, 500);
  assert.ok(r.erro.startsWith("Resend respondeu 500"));
  assert.equal(chamadas.length, 1);
});

test("rede que cai vira falha com status nulo, sem repetir", async () => {
  const { fetchImpl, chamadas } = provedor(new Error("rede fora do ar"));
  const r = await enviarEmailCobranca(email, opcoes(fetchImpl));
  assert.deepEqual(r, { ok: false, status: null, erro: "rede fora do ar" });
  assert.equal(chamadas.length, 1);
});

test("sem chave não chama o provedor", async () => {
  const { fetchImpl, chamadas } = provedor(resposta(200));
  const r = await enviarEmailCobranca(email, opcoes(fetchImpl, { apiKey: "" }));
  assert.equal(r.ok, false);
  assert.equal(r.status, null);
  assert.equal(chamadas.length, 0);
});

test("a chave nunca aparece no erro", async () => {
  const { fetchImpl } = provedor(new Error("falhou com chave-falsa na conexão"));
  const r = await enviarEmailCobranca(email, opcoes(fetchImpl));
  assert.equal(r.ok, false);
  assert.ok(!r.erro.includes("chave-falsa"));
  const { fetchImpl: f2 } = provedor(resposta(401, { message: "chave-falsa inválida" }));
  const r2 = await enviarEmailCobranca(email, opcoes(f2));
  assert.ok(!r2.erro.includes("chave-falsa"));
});

test("o erro guardado é curto", async () => {
  const { fetchImpl } = provedor(resposta(422, { message: "x".repeat(5000) }));
  const r = await enviarEmailCobranca(email, opcoes(fetchImpl));
  assert.ok(r.erro.length <= 300);
});
