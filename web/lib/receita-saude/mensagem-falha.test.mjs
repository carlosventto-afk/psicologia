import test from "node:test";
import assert from "node:assert/strict";
import { mensagemDaFalha } from "./mensagem-falha.js";

// Dados fictícios (o repositório é público). O texto "cru" abaixo imita o que a Rebots devolveria
// e NUNCA pode aparecer na mensagem que vai ao navegador.
const TEXTO_CRU = "texto-cru-da-rebots-com-detalhe-interno";
const CODIGO_CRU = "ISSUER_ERROR_999";
const falha = (tipo) => ({ ok: false, tipo, status: 400, codigo: CODIGO_CRU, mensagem: TEXTO_CRU });

const OPERACOES = ["ativar", "desativar", "cancelar"];
const TIPOS_DE_RECUSA = ["validacao", "conflito", "inexistente", "tipo-que-nao-existe"];

test("mensagemDaFalha: nada do que a Rebots devolveu (texto nem código) chega à mensagem, em nenhuma operação", () => {
  const tipos = ["temporario", "auth", "proibido", ...TIPOS_DE_RECUSA];
  for (const operacao of [...OPERACOES, "operacao-que-nao-existe", undefined]) {
    for (const tipo of tipos) {
      const mensagem = mensagemDaFalha(falha(tipo), operacao);
      assert.equal(typeof mensagem, "string");
      assert.ok(mensagem.length > 0);
      assert.ok(!mensagem.includes(TEXTO_CRU), `${operacao}/${tipo}: texto cru vazou: ${mensagem}`);
      assert.ok(!mensagem.includes(CODIGO_CRU), `${operacao}/${tipo}: código cru vazou: ${mensagem}`);
    }
  }
});

test("mensagemDaFalha: a recusa fala da operação que foi pedida (desativar não diz que recusou o cadastro)", () => {
  const ativar = mensagemDaFalha(falha("validacao"), "ativar");
  const desativar = mensagemDaFalha(falha("validacao"), "desativar");
  const cancelar = mensagemDaFalha(falha("validacao"), "cancelar");

  assert.match(ativar, /cadastro do emissor/);
  assert.match(desativar, /desativação do emissor/);
  assert.doesNotMatch(desativar, /cadastro/);
  assert.match(cancelar, /cancelamento do recibo/);
  assert.doesNotMatch(cancelar, /emissor/);
  assert.equal(new Set([ativar, desativar, cancelar]).size, 3, "três textos diferentes");
});

test("mensagemDaFalha: cada tipo de recusa dá o mesmo texto fixo da operação", () => {
  for (const operacao of OPERACOES) {
    const textos = new Set(TIPOS_DE_RECUSA.map((tipo) => mensagemDaFalha(falha(tipo), operacao)));
    assert.equal(textos.size, 1, operacao);
  }
});

test("mensagemDaFalha: falha passageira, de autenticação e de autorização têm texto próprio, igual em toda operação", () => {
  for (const tipo of ["temporario", "auth", "proibido"]) {
    const textos = new Set(OPERACOES.map((operacao) => mensagemDaFalha(falha(tipo), operacao)));
    assert.equal(textos.size, 1, tipo);
  }
  assert.match(mensagemDaFalha(falha("temporario"), "ativar"), /Tente de novo em alguns minutos/);
  assert.match(mensagemDaFalha(falha("auth"), "ativar"), /autenticar/);
  assert.match(mensagemDaFalha(falha("proibido"), "ativar"), /não autorizou/);
});

test("mensagemDaFalha: operação desconhecida ou ausente e falha sem forma usam um texto genérico, sem lançar", () => {
  const generico = mensagemDaFalha(falha("validacao"), "operacao-que-nao-existe");
  assert.match(generico, /não concluiu a operação/);
  assert.equal(mensagemDaFalha(falha("validacao"), undefined), generico);
  assert.equal(mensagemDaFalha(null, "operacao-que-nao-existe"), generico);

  // Sem falha reconhecível, a operação ainda manda no texto.
  assert.equal(mensagemDaFalha(undefined, "ativar"), mensagemDaFalha(falha("validacao"), "ativar"));
  assert.equal(mensagemDaFalha({}, "cancelar"), mensagemDaFalha(falha("validacao"), "cancelar"));
});

test("mensagemDaFalha: não herda nome de operação do protótipo (toString, constructor)", () => {
  for (const operacao of ["toString", "constructor", "__proto__", "hasOwnProperty"]) {
    const mensagem = mensagemDaFalha(falha("validacao"), operacao);
    assert.equal(typeof mensagem, "string", operacao);
    assert.match(mensagem, /não concluiu a operação/, operacao);
  }
});
