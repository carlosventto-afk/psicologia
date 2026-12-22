import test from "node:test";
import assert from "node:assert/strict";
import { ACOES, MOTIVO_MAXIMO, ROTULOS_ACAO, acoesDoRecibo, reciboOcupaOLugar, textosDoCancelamento } from "./acoes-recibo.js";
import { PRAZO_CANCELAMENTO_DIAS, PRECO_PROCESSAMENTO_CENTAVOS } from "./constantes.js";

const recibo = (extra = {}) => ({ status: "emitido", ambiente: "producao", erro_reenviavel: false, ...extra });
const noAmbiente = { ambienteAtual: "producao" };

test("fila, processando e cancelando: nenhuma ação de emissão (só esperar); cancelando ainda mostra o PDF", () => {
  assert.deepEqual(acoesDoRecibo(recibo({ status: "fila" }), noAmbiente), []);
  assert.deepEqual(acoesDoRecibo(recibo({ status: "processando" }), noAmbiente), []);
  assert.deepEqual(acoesDoRecibo(recibo({ status: "cancelando" }), noAmbiente), [ACOES.VER_PDF]);
});

test("emitido em produção: ver PDF, reenviar ao pagador e cancelar, nessa ordem", () => {
  assert.deepEqual(acoesDoRecibo(recibo(), noAmbiente), [ACOES.VER_PDF, ACOES.REENVIAR_ENTREGA, ACOES.CANCELAR]);
});

test("emitido em sandbox: sem reenviar ao pagador (nunca é entregue), mas com PDF e cancelar", () => {
  const r = recibo({ ambiente: "sandbox" });
  assert.deepEqual(acoesDoRecibo(r, { ambienteAtual: "sandbox" }), [ACOES.VER_PDF, ACOES.CANCELAR]);
});

test("emitido de outro ambiente que o da API: sem cancelar (a ação recusaria), mantém PDF e reenvio", () => {
  assert.deepEqual(acoesDoRecibo(recibo(), { ambienteAtual: "sandbox" }), [ACOES.VER_PDF, ACOES.REENVIAR_ENTREGA]);
  assert.deepEqual(acoesDoRecibo(recibo(), { ambienteAtual: null }), [ACOES.VER_PDF, ACOES.REENVIAR_ENTREGA]);
});

test("erro corrigível oferece só Reenviar corrigido; erro definitivo, só Emitir de novo", () => {
  assert.deepEqual(acoesDoRecibo(recibo({ status: "erro", erro_reenviavel: true }), noAmbiente), [ACOES.REENVIAR_CORRIGIDO]);
  assert.deepEqual(acoesDoRecibo(recibo({ status: "erro", erro_reenviavel: false }), noAmbiente), [ACOES.EMITIR_DE_NOVO]);
  // erro_reenviavel ausente conta como definitivo
  assert.deepEqual(acoesDoRecibo({ status: "erro", ambiente: "producao" }, noAmbiente), [ACOES.EMITIR_DE_NOVO]);
});

test("erro de outro ambiente: nenhuma ação (as duas recusariam)", () => {
  assert.deepEqual(acoesDoRecibo(recibo({ status: "erro", erro_reenviavel: true }), { ambienteAtual: "sandbox" }), []);
  assert.deepEqual(acoesDoRecibo(recibo({ status: "erro" }), {}), []);
});

test("cancelado: ver PDF e Emitir de novo; já refeito, só o PDF", () => {
  assert.deepEqual(acoesDoRecibo(recibo({ status: "cancelado" }), noAmbiente), [ACOES.VER_PDF, ACOES.EMITIR_DE_NOVO]);
  assert.deepEqual(acoesDoRecibo(recibo({ status: "cancelado" }), { ...noAmbiente, refeito: true }), [ACOES.VER_PDF]);
  assert.deepEqual(acoesDoRecibo(recibo({ status: "erro" }), { ...noAmbiente, refeito: true }), []);
});

test("não existe ação 'Emitir' por recibo (R20): só as cinco do conjunto", () => {
  assert.deepEqual(Object.values(ACOES).sort(), [
    "cancelar",
    "emitir_de_novo",
    "reenviar_corrigido",
    "reenviar_entrega",
    "ver_pdf",
  ]);
  for (const chave of Object.values(ACOES)) assert.ok(ROTULOS_ACAO[chave], `rótulo de ${chave}`);
  for (const status of ["fila", "processando", "emitido", "erro", "cancelando", "cancelado", "desconhecido", undefined]) {
    for (const erro_reenviavel of [true, false]) {
      for (const ambiente of ["sandbox", "producao"]) {
        const lista = acoesDoRecibo({ status, ambiente, erro_reenviavel }, { ambienteAtual: ambiente });
        for (const a of lista) assert.ok(Object.values(ACOES).includes(a));
      }
    }
  }
});

test("recibo nulo ou de status desconhecido não lança nem oferece ação", () => {
  assert.deepEqual(acoesDoRecibo(null, noAmbiente), []);
  assert.deepEqual(acoesDoRecibo({ status: "outro", ambiente: "producao" }, noAmbiente), []);
});

test("reciboOcupaOLugar segue o índice único: fila/processando/emitido/cancelando e erro corrigível", () => {
  for (const status of ["fila", "processando", "emitido", "cancelando"]) assert.equal(reciboOcupaOLugar({ status }), true);
  assert.equal(reciboOcupaOLugar({ status: "erro", erro_reenviavel: true }), true);
  assert.equal(reciboOcupaOLugar({ status: "erro", erro_reenviavel: false }), false);
  assert.equal(reciboOcupaOLugar({ status: "cancelado" }), false);
  assert.equal(reciboOcupaOLugar(null), false);
});

test("aviso do cancelamento: conta como processamento (preço da constante) e cita o prazo da constante", () => {
  const textos = textosDoCancelamento();
  assert.equal(textos.length, 2);
  assert.match(textos[0], /conta como um processamento/);
  assert.match(textos[0], /R\$ 0,31 por emissão ou cancelamento/);
  assert.equal(PRECO_PROCESSAMENTO_CENTAVOS, 31);
  assert.match(textos[1], new RegExp(`em até ${PRAZO_CANCELAMENTO_DIAS} dias`));
});

test("aviso do cancelamento fora do prazo acrescenta o alerta de que a tentativa também custa", () => {
  const textos = textosDoCancelamento({ prazoVencido: true });
  assert.equal(textos.length, 3);
  assert.match(textos[2], new RegExp(`mais de ${PRAZO_CANCELAMENTO_DIAS} dias`));
  assert.match(textos[2], /também conta como processamento/);
});

test("nenhum texto da tela cita franquia, excedente ou pacote", () => {
  const todos = [...textosDoCancelamento({ prazoVencido: true }), ...Object.values(ROTULOS_ACAO)].join(" ");
  assert.doesNotMatch(todos, /franquia|inclus|exceden|excedente|pacote|contrato/i);
});

test("o limite do motivo é o da ação do servidor", () => {
  assert.equal(MOTIVO_MAXIMO, 255);
});
