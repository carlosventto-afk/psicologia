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
  await a.gravar("token-novo");
  assert.equal(linha("sandbox").token, "token-novo");
  assert.equal(linha("sandbox").obtido_em, "2026-12-21T12:00:00.000Z");
  assert.equal(linha("sandbox").renovando_ate, null);
  assert.equal(await a.ler(), "token-novo");
  // liberada a reserva, a próxima renovação consegue reservar de novo
  assert.equal(await a.tentarReservarRenovacao(30), true);
});

test("gravar cria a linha do ambiente se ela ainda não existir", async () => {
  const { supabase, linha, armazem } = montar();
  await armazem("producao").gravar("token-p");
  assert.equal(supabase.tabelas.ReceitaSaudeToken.length, 1);
  assert.equal(linha("producao").token, "token-p");
});

test("liberarReserva limpa a reserva sem mexer no token", async () => {
  const { linha, armazem } = montar();
  const a = armazem();
  await a.gravar("token-a");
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
  const { armazem, linha } = montar();
  const a = armazem();
  await a.gravar("antigo");
  await a.tentarReservarRenovacao(30);
  const esperas = [];
  const esperar = async (ms) => {
    esperas.push(ms);
    if (esperas.length === 3) await armazem().gravar("novo"); // a outra instância termina na 3ª espera
  };
  assert.equal(await a.aguardarOutraRenovacao("antigo", esperar), "novo");
  assert.equal(esperas.length, 3);
  assert.equal(linha("sandbox").renovando_ate, null);
});

test("aguardarOutraRenovacao com token antigo nulo espera o primeiro token aparecer", async () => {
  const { armazem } = montar();
  const a = armazem();
  await a.tentarReservarRenovacao(30);
  let chamadas = 0;
  const esperar = async () => {
    chamadas += 1;
    if (chamadas === 2) await armazem().gravar("primeiro");
  };
  assert.equal(await a.aguardarOutraRenovacao(null, esperar), "primeiro");
});

test("aguardarOutraRenovacao desiste em ~10 s se o token não mudar e a reserva continua ativa", async () => {
  const { armazem } = montar();
  const a = armazem();
  await a.gravar("antigo");
  await a.tentarReservarRenovacao(30);
  let esperadoMs = 0;
  const resultado = await a.aguardarOutraRenovacao("antigo", async (ms) => {
    esperadoMs += ms;
  });
  assert.equal(resultado, null);
  assert.equal(esperadoMs, 10_000);
});

test("aguardarOutraRenovacao desiste logo se quem renovava soltou a reserva sem gravar token novo", async () => {
  const { armazem } = montar();
  const a = armazem();
  await a.gravar("antigo");
  await a.tentarReservarRenovacao(30);
  let esperas = 0;
  const resultado = await a.aguardarOutraRenovacao("antigo", async () => {
    esperas += 1;
    await armazem().liberarReserva(); // quem renovava falhou e soltou a reserva
  });
  assert.equal(resultado, null);
  assert.equal(esperas, 1);
});

test("falha do banco vira erro com código, sem vazar token", async () => {
  const supabase = criarFakeSupabase({}); // tabela inexistente: toda consulta devolve erro
  const a = criarArmazemDeToken(supabase, "sandbox", { agora: () => AGORA });
  await assert.rejects(a.ler(), /ReceitaSaudeToken.*42P01/);
  await assert.rejects(a.tentarReservarRenovacao(30), /42P01/);
  await assert.rejects(a.gravar("segredo-que-nao-pode-vazar"), (erro) => {
    assert.match(erro.message, /42P01/);
    assert.doesNotMatch(erro.message, /segredo-que-nao-pode-vazar/);
    return true;
  });
});
