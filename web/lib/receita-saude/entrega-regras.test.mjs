import test from "node:test";
import assert from "node:assert/strict";
import {
  canaisDoRecibo,
  montarEmailRecibo,
  montarEmailCopiaProfissional,
  montarMensagemWhatsappRecibo,
} from "./entrega-regras.js";

// Dados fictícios (o repositório é público).
const COMPLETO = {
  ambiente: "producao",
  pagadorEmail: "a@example.com",
  pagadorTelefone: "(11) 99999-0000",
  optInWhatsapp: true,
  jaEnviadoEmail: false,
  jaEnviadoWhatsapp: false,
  jaCopiouProfissional: false,
  emailProfissional: "p@example.com",
};

test("canaisDoRecibo: fora de produção nada é entregue, mesmo com todos os dados", () => {
  assert.deepEqual(canaisDoRecibo({ ...COMPLETO, ambiente: "sandbox" }), {
    email: false,
    whatsapp: false,
    copiaProfissional: false,
  });
  assert.deepEqual(canaisDoRecibo({ ...COMPLETO, ambiente: undefined }), {
    email: false,
    whatsapp: false,
    copiaProfissional: false,
  });
  assert.deepEqual(canaisDoRecibo({ ...COMPLETO, ambiente: "homologacao" }), {
    email: false,
    whatsapp: false,
    copiaProfissional: false,
  });
});

test("canaisDoRecibo: produção com todos os dados libera os três canais", () => {
  assert.deepEqual(canaisDoRecibo(COMPLETO), {
    email: true,
    whatsapp: true,
    copiaProfissional: true,
  });
});

test("canaisDoRecibo: WhatsApp exige opt-in estritamente true", () => {
  assert.equal(canaisDoRecibo({ ...COMPLETO, optInWhatsapp: false }).whatsapp, false);
  assert.equal(canaisDoRecibo({ ...COMPLETO, optInWhatsapp: undefined }).whatsapp, false);
  assert.equal(canaisDoRecibo({ ...COMPLETO, optInWhatsapp: "true" }).whatsapp, false);
  assert.equal(canaisDoRecibo({ ...COMPLETO, optInWhatsapp: false }).email, true);
});

test("canaisDoRecibo: WhatsApp exige telefone utilizável", () => {
  assert.equal(canaisDoRecibo({ ...COMPLETO, pagadorTelefone: "12345" }).whatsapp, false);
  assert.equal(canaisDoRecibo({ ...COMPLETO, pagadorTelefone: null }).whatsapp, false);
  assert.equal(canaisDoRecibo({ ...COMPLETO, pagadorTelefone: "11999990000" }).whatsapp, true);
});

test("canaisDoRecibo: e-mail do pagador exige endereço válido", () => {
  assert.equal(canaisDoRecibo({ ...COMPLETO, pagadorEmail: null }).email, false);
  assert.equal(canaisDoRecibo({ ...COMPLETO, pagadorEmail: "   " }).email, false);
  assert.equal(canaisDoRecibo({ ...COMPLETO, pagadorEmail: "sem-arroba" }).email, false);
  assert.equal(canaisDoRecibo({ ...COMPLETO, pagadorEmail: "a b@example.com" }).email, false);
});

test("canaisDoRecibo: já enviado não reenvia", () => {
  assert.equal(canaisDoRecibo({ ...COMPLETO, jaEnviadoEmail: true }).email, false);
  assert.equal(canaisDoRecibo({ ...COMPLETO, jaEnviadoEmail: true }).whatsapp, true);
  assert.equal(canaisDoRecibo({ ...COMPLETO, jaEnviadoWhatsapp: true }).whatsapp, false);
  assert.equal(canaisDoRecibo({ ...COMPLETO, jaEnviadoWhatsapp: true }).email, true);
});

test("canaisDoRecibo: cópia ao profissional vale mesmo sem e-mail do pagador", () => {
  const canais = canaisDoRecibo({
    ...COMPLETO,
    pagadorEmail: null,
    pagadorTelefone: null,
    optInWhatsapp: false,
  });
  assert.deepEqual(canais, { email: false, whatsapp: false, copiaProfissional: true });
});

test("canaisDoRecibo: cópia ao profissional exige e-mail válido e não ter sido feita", () => {
  assert.equal(canaisDoRecibo({ ...COMPLETO, emailProfissional: null }).copiaProfissional, false);
  assert.equal(canaisDoRecibo({ ...COMPLETO, emailProfissional: "invalido" }).copiaProfissional, false);
  assert.equal(canaisDoRecibo({ ...COMPLETO, jaCopiouProfissional: true }).copiaProfissional, false);
  // A cópia é independente do envio ao pagador.
  assert.equal(canaisDoRecibo({ ...COMPLETO, jaCopiouProfissional: true }).email, true);
  assert.equal(canaisDoRecibo({ ...COMPLETO, jaEnviadoEmail: true }).copiaProfissional, true);
});

test("canaisDoRecibo: devolve sempre booleanos", () => {
  const canais = canaisDoRecibo({ ambiente: "producao" });
  assert.deepEqual(canais, { email: false, whatsapp: false, copiaProfissional: false });
});

test("montarEmailRecibo: assunto e corpo neutros, com o recibo em anexo", () => {
  const { subject, html } = montarEmailRecibo({ pagadorNome: "Ana", nomeProfissional: "Bruno" });
  assert.match(subject, /Recibo do Receita Saúde/);
  assert.match(html, /Ana/);
  assert.match(html, /Bruno/);
  assert.match(html, /Recibo do Receita Saúde/);
  assert.match(html, /anexo/);
});

test("montarEmailRecibo: escapa nomes e não deixa quebra de linha no assunto", () => {
  const { subject, html } = montarEmailRecibo({
    pagadorNome: "<b>X</b>",
    nomeProfissional: "<script>alert(1)</script>\r\nBcc: x@example.com",
  });
  assert.ok(!html.includes("<b>X</b>"));
  assert.ok(!html.includes("<script>"));
  assert.match(html, /&lt;b&gt;X&lt;\/b&gt;/);
  assert.ok(!/[\r\n]/.test(subject));
});

test("montarEmailRecibo: funciona sem nomes", () => {
  const { subject, html } = montarEmailRecibo({});
  assert.ok(subject.length > 0);
  assert.ok(!html.includes("undefined"));
  assert.ok(!html.includes("null"));
});

test("montarEmailCopiaProfissional: mostra pagador, valor e data formatados", () => {
  const { subject, html } = montarEmailCopiaProfissional({
    pagadorNome: "Ana",
    valor: 1234.5,
    dataPagamento: "2027-01-10",
    nomeProfissional: "Bruno",
  });
  assert.match(subject, /Ana/);
  assert.match(html, /Ana/);
  assert.match(html, /Bruno/);
  assert.match(html, /R\$ 1\.234,50/);
  assert.match(html, /10\/01\/2027/);
  assert.match(html, /anexo/);
});

test("montarEmailCopiaProfissional: escapa nome do pagador e do profissional", () => {
  const { subject, html } = montarEmailCopiaProfissional({
    pagadorNome: "<b>X</b>",
    valor: 100,
    dataPagamento: "2027-01-10",
    nomeProfissional: "<i>Y</i>",
  });
  assert.ok(!html.includes("<b>X</b>"));
  assert.ok(!html.includes("<i>Y</i>"));
  assert.match(html, /&lt;b&gt;X&lt;\/b&gt;/);
  assert.ok(!/[\r\n]/.test(subject));
});

test("montarEmailCopiaProfissional: data não reconhecida vai escapada, sem quebrar", () => {
  const { html } = montarEmailCopiaProfissional({
    pagadorNome: "Ana",
    valor: 50,
    dataPagamento: "<u>ontem</u>",
    nomeProfissional: "Bruno",
  });
  assert.ok(!html.includes("<u>ontem</u>"));
  assert.ok(!html.includes("undefined"));
});

test("montarMensagemWhatsappRecibo: identifica o profissional e fala do recibo", () => {
  const texto = montarMensagemWhatsappRecibo({ nomeProfissional: "Ana" });
  assert.ok(texto.includes("Ana"));
  assert.match(texto, /Recibo do Receita Saúde/);
  assert.ok(!texto.includes("undefined"));
});

test("montarMensagemWhatsappRecibo: funciona sem nome do profissional", () => {
  const texto = montarMensagemWhatsappRecibo({});
  assert.match(texto, /Recibo do Receita Saúde/);
  assert.ok(!texto.includes("undefined"));
  assert.ok(!texto.includes("null"));
});

test("textos ao paciente nunca mencionam o custo da emissão", () => {
  const textos = [
    montarEmailRecibo({ pagadorNome: "Ana", nomeProfissional: "Bruno" }).html,
    montarEmailRecibo({ pagadorNome: "Ana", nomeProfissional: "Bruno" }).subject,
    montarMensagemWhatsappRecibo({ nomeProfissional: "Bruno" }),
  ];
  for (const texto of textos) {
    assert.ok(!/0,31/.test(texto), texto);
    assert.ok(!/R\$/.test(texto), texto);
  }
});
