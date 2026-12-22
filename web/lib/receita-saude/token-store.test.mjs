import test from "node:test";
import assert from "node:assert/strict";
import { criarFakeSupabase } from "./_fake-supabase.mjs";
import { criarArmazemDeToken } from "./token-store.js";

const AGORA = new Date("2026-12-21T12:00:00.000Z");

function montar(linhas = []) {
  const supabase = criarFakeSupabase({ ReceitaSaudeToken: linhas }, { unicas: { ReceitaSaudeToken: ["ambiente"] } });
  const linha = (ambiente) => supabase.tabelas.ReceitaSaudeToken.find((l) => l.ambiente === ambiente);
  const armazem = (ambiente = "sandbox", agora = () => AGORA) => criarArmazemDeToken(supabase, ambiente, { agora });
  return { supabase, linha, armazem };
}

// O armazém só grava o token quando a reserva é dele; os testes que só precisam de um
// token já guardado o semeiam direto na tabela (como se outra renovação o tivesse gravado).
function semear(supabase, ambiente, token) {
  const existente = supabase.tabelas.ReceitaSaudeToken.find((l) => l.ambiente === ambiente);
  if (existente) existente.token = token;
  else supabase.tabelas.ReceitaSaudeToken.push({ ambiente, token, obtido_em: null, renovando_ate: null });
}

test("ler devolve null sem linha ou sem token, e o token quando existe", async () => {
  const { supabase, armazem } = montar();
  assert.equal(await armazem().ler(), null);

  supabase.tabelas.ReceitaSaudeToken.push({ ambiente: "sandbox", token: null, obtido_em: null, renovando_ate: null });
  assert.equal(await armazem().ler(), null);

  supabase.tabelas.ReceitaSaudeToken[0].token = "token-a";
  assert.equal(await armazem().ler(), "token-a");
});

test("dois tentarReservarRenovacao(30) seguidos: o primeiro ganha, o segundo perde", async () => {
  const { linha, armazem } = montar();
  const a = armazem();
  assert.deepEqual([await a.tentarReservarRenovacao(30), await a.tentarReservarRenovacao(30)], [true, false]);
  // A linha do ambiente foi criada pelo armazém e a reserva vale agora + 30 s.
  assert.equal(linha("sandbox").renovando_ate, "2026-12-21T12:00:30.000Z");
});

test("a reserva também é exclusiva entre dois armazéns do mesmo ambiente (duas instâncias)", async () => {
  const { armazem } = montar();
  const resultados = await Promise.all([armazem().tentarReservarRenovacao(30), armazem().tentarReservarRenovacao(30)]);
  assert.deepEqual(resultados.slice().sort(), [false, true]);
});

test("reserva vencida (renovando_ate no passado) pode ser tomada de novo", async () => {
  const { linha, armazem } = montar([
    { ambiente: "sandbox", token: "velho", obtido_em: null, renovando_ate: "2026-12-21T11:59:59.000Z" },
  ]);
  assert.equal(await armazem().tentarReservarRenovacao(30), true);
  assert.equal(linha("sandbox").renovando_ate, "2026-12-21T12:00:30.000Z");
  assert.equal(linha("sandbox").token, "velho", "reservar não mexe no token");
});

test("reserva ainda no futuro não é tomada", async () => {
  const { linha, armazem } = montar([
    { ambiente: "sandbox", token: "velho", obtido_em: null, renovando_ate: "2026-12-21T12:00:10.000Z" },
  ]);
  assert.equal(await armazem().tentarReservarRenovacao(30), false);
  assert.equal(linha("sandbox").renovando_ate, "2026-12-21T12:00:10.000Z");
});

test("gravar guarda o token, marca obtido_em e limpa a reserva", async () => {
  const { linha, armazem } = montar();
  const a = armazem();
  await a.tentarReservarRenovacao(30);
  assert.deepEqual(await a.gravar("token-novo"), { gravado: true, token: "token-novo" });
  assert.equal(linha("sandbox").token, "token-novo");
  assert.equal(linha("sandbox").obtido_em, "2026-12-21T12:00:00.000Z");
  assert.equal(linha("sandbox").renovando_ate, null);
  assert.equal(await a.ler(), "token-novo");
  // liberada a reserva, a próxima renovação consegue reservar de novo
  assert.equal(await a.tentarReservarRenovacao(30), true);
});

test("reservar cria a linha do ambiente e gravar a preenche", async () => {
  const { supabase, linha, armazem } = montar();
  const producao = armazem("producao");
  await producao.tentarReservarRenovacao(30);
  await producao.gravar("token-p");
  assert.equal(supabase.tabelas.ReceitaSaudeToken.length, 1);
  assert.equal(linha("producao").token, "token-p");
});

test("liberarReserva limpa a reserva sem mexer no token", async () => {
  const { supabase, linha, armazem } = montar();
  semear(supabase, "sandbox", "token-a");
  const a = armazem();
  await a.tentarReservarRenovacao(30);
  await a.liberarReserva();
  assert.equal(linha("sandbox").renovando_ate, null);
  assert.equal(linha("sandbox").token, "token-a");
});

test("ambientes diferentes não se afetam", async () => {
  const { linha, armazem } = montar();
  const sandbox = armazem("sandbox");
  const producao = armazem("producao");
  assert.equal(await sandbox.tentarReservarRenovacao(30), true);
  assert.equal(await producao.tentarReservarRenovacao(30), true, "a reserva do sandbox não trava a produção");
  await sandbox.gravar("token-s");
  assert.equal(await sandbox.ler(), "token-s");
  assert.equal(await producao.ler(), null);
  assert.notEqual(linha("producao").renovando_ate, null, "gravar no sandbox não limpou a reserva da produção");
});

test("aguardarOutraRenovacao devolve o token assim que ele muda, sem esperar o limite", async () => {
  const { supabase, armazem, linha } = montar();
  semear(supabase, "sandbox", "antigo");
  const dono = armazem();
  await dono.tentarReservarRenovacao(30);
  const a = armazem();
  const esperas = [];
  const esperar = async (ms) => {
    esperas.push(ms);
    if (esperas.length === 3) await dono.gravar("novo"); // a outra instância termina na 3ª espera
  };
  assert.equal(await a.aguardarOutraRenovacao("antigo", esperar), "novo");
  assert.equal(esperas.length, 3);
  assert.equal(linha("sandbox").renovando_ate, null);
});

test("aguardarOutraRenovacao com token antigo nulo espera o primeiro token aparecer", async () => {
  const { armazem } = montar();
  const dono = armazem();
  await dono.tentarReservarRenovacao(30);
  const a = armazem();
  let chamadas = 0;
  const esperar = async () => {
    chamadas += 1;
    if (chamadas === 2) await dono.gravar("primeiro");
  };
  assert.equal(await a.aguardarOutraRenovacao(null, esperar), "primeiro");
});

test("aguardarOutraRenovacao desiste em ~10 s se o token não mudar e a reserva continua ativa", async () => {
  const { supabase, armazem } = montar();
  semear(supabase, "sandbox", "antigo");
  await armazem().tentarReservarRenovacao(30);
  const a = armazem();
  let esperadoMs = 0;
  const resultado = await a.aguardarOutraRenovacao("antigo", async (ms) => {
    esperadoMs += ms;
  });
  assert.equal(resultado, null);
  assert.equal(esperadoMs, 10_000);
});

test("aguardarOutraRenovacao desiste logo se quem renovava soltou a reserva sem gravar token novo", async () => {
  const { supabase, armazem } = montar();
  semear(supabase, "sandbox", "antigo");
  const dono = armazem();
  await dono.tentarReservarRenovacao(30);
  const a = armazem();
  let esperas = 0;
  const resultado = await a.aguardarOutraRenovacao("antigo", async () => {
    esperas += 1;
    await dono.liberarReserva(); // quem renovava falhou e soltou a reserva
  });
  assert.equal(resultado, null);
  assert.equal(esperas, 1);
});

test("falha do banco vira erro com código, sem vazar token", async () => {
  const supabase = criarFakeSupabase({}); // tabela inexistente: toda consulta devolve erro
  const a = criarArmazemDeToken(supabase, "sandbox", { agora: () => AGORA });
  await assert.rejects(a.ler(), /ReceitaSaudeToken.*42P01/);
  await assert.rejects(a.tentarReservarRenovacao(30), /42P01/);
});

test("falha do banco ao gravar vira erro com código, sem vazar token", async () => {
  const { supabase, armazem } = montar();
  const a = armazem();
  await a.tentarReservarRenovacao(30);
  delete supabase.tabelas.ReceitaSaudeToken; // a tabela some depois da reserva: toda consulta passa a falhar
  await assert.rejects(a.gravar("segredo-que-nao-pode-vazar"), (erro) => {
    assert.match(erro.message, /42P01/);
    assert.doesNotMatch(erro.message, /segredo-que-nao-pode-vazar/);
    return true;
  });
});

// --- Reserva só se solta e só se grava por quem a detém -------------------------------

// A reserva de `a` vence (12:00:30) e `b`, mais tarde (12:01), toma a vaga vencida.
async function reservaTomadaPorOutro() {
  const cenario = montar();
  cenario.semear = (t) => semear(cenario.supabase, "sandbox", t);
  cenario.semear("velho");
  const a = cenario.armazem("sandbox", () => AGORA);
  const b = cenario.armazem("sandbox", () => new Date("2026-12-21T12:01:00.000Z"));
  assert.equal(await a.tentarReservarRenovacao(30), true);
  assert.equal(await b.tentarReservarRenovacao(30), true, "a reserva de a venceu e b a tomou");
  return { ...cenario, a, b, reservaDeB: "2026-12-21T12:01:30.000Z" };
}

test("quem perdeu a reserva vencida não solta a reserva nova de outro", async () => {
  const { a, linha, reservaDeB } = await reservaTomadaPorOutro();
  assert.equal(linha("sandbox").renovando_ate, reservaDeB);
  assert.equal(await a.liberarReserva(), false, "a reserva não é mais dele");
  assert.equal(linha("sandbox").renovando_ate, reservaDeB, "a reserva de b continua de pé");
});

test("quem perdeu a reserva vencida não sobrescreve o token nem limpa a reserva de outro", async () => {
  const { a, linha, reservaDeB } = await reservaTomadaPorOutro();
  const resultado = await a.gravar("token-do-retardatario");
  assert.deepEqual(resultado, { gravado: false, token: "velho" }, "devolve o token guardado, relido");
  assert.equal(linha("sandbox").token, "velho");
  assert.equal(linha("sandbox").renovando_ate, reservaDeB);
  assert.equal(linha("sandbox").obtido_em, null);
});

test("quem perdeu a reserva recebe o token que o novo dono gravou, relido do banco", async () => {
  const { a, b, linha } = await reservaTomadaPorOutro();
  assert.deepEqual(await b.gravar("token-de-b"), { gravado: true, token: "token-de-b" });
  assert.deepEqual(await a.gravar("token-do-retardatario"), { gravado: false, token: "token-de-b" });
  assert.equal(linha("sandbox").token, "token-de-b");
});

test("o dono atual continua gravando e soltando normalmente depois do atraso do outro", async () => {
  const { a, b, linha } = await reservaTomadaPorOutro();
  await a.liberarReserva();
  assert.deepEqual(await b.gravar("token-de-b"), { gravado: true, token: "token-de-b" });
  assert.equal(linha("sandbox").renovando_ate, null);
  assert.equal(linha("sandbox").token, "token-de-b");
});

test("erro de banco ao gravar não esquece a reserva: ela ainda pode ser solta depois", async () => {
  const { supabase, armazem, linha } = montar();
  const a = armazem();
  await a.tentarReservarRenovacao(30);
  const tabela = supabase.tabelas.ReceitaSaudeToken;
  supabase.tabelas.ReceitaSaudeToken = undefined; // a consulta falha uma vez
  await assert.rejects(a.gravar("x"), /42P01/);
  supabase.tabelas.ReceitaSaudeToken = tabela; // o banco volta
  assert.equal(await a.liberarReserva(), true);
  assert.equal(linha("sandbox").renovando_ate, null);
});

test("quem nunca reservou não grava nem solta nada", async () => {
  const { supabase, linha, armazem } = montar();
  semear(supabase, "sandbox", "velho");
  const dono = armazem();
  await dono.tentarReservarRenovacao(30);
  const intruso = armazem();
  assert.equal(await intruso.liberarReserva(), false);
  assert.deepEqual(await intruso.gravar("intruso"), { gravado: false, token: "velho" });
  assert.equal(linha("sandbox").token, "velho");
  assert.equal(linha("sandbox").renovando_ate, "2026-12-21T12:00:30.000Z");
});

test("depois de gravar ou de soltar a reserva, uma segunda chamada não faz mais nada", async () => {
  const { armazem, linha } = montar();
  const a = armazem();
  await a.tentarReservarRenovacao(30);
  assert.equal(await a.liberarReserva(), true);
  assert.equal(await a.liberarReserva(), false);
  assert.deepEqual(await a.gravar("tardio"), { gravado: false, token: null });
  assert.equal(linha("sandbox").token ?? null, null);
});
