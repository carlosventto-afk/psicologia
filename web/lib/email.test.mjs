import test from "node:test";
import assert from "node:assert/strict";
import { REMETENTE_PADRAO, enviarEmailNotaFiscal, sendEmail } from "./email.js";

function provedor({ status = 200, corpo = { id: "msg_1" } } = {}) {
  const chamadas = [];
  const fetchImpl = async (url, opcoes) => {
    chamadas.push({ url, opcoes, enviado: JSON.parse(opcoes.body) });
    return { ok: status >= 200 && status < 300, status, json: async () => corpo, text: async () => JSON.stringify(corpo) };
  };
  return { chamadas, fetchImpl };
}

const mensagem = { to: "paciente@example.invalid", subject: "Assunto", html: "<p>Oi</p>" };

test("sem RESEND_FROM_EMAIL usa o remetente padrão do PsiAgente", async () => {
  const { chamadas, fetchImpl } = provedor();
  await sendEmail(mensagem, { env: { RESEND_API_KEY: "chave" }, fetchImpl });
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].enviado.from, "PsiAgente <no-reply@psiagente.com.br>");
  assert.equal(REMETENTE_PADRAO, "PsiAgente <no-reply@psiagente.com.br>");
});

test("RESEND_FROM_EMAIL, quando definido, vence o padrão; vazio ou só espaços não conta", async () => {
  const a = provedor();
  await sendEmail(mensagem, { env: { RESEND_API_KEY: "chave", RESEND_FROM_EMAIL: "Outro <outro@example.invalid>" }, fetchImpl: a.fetchImpl });
  assert.equal(a.chamadas[0].enviado.from, "Outro <outro@example.invalid>");

  const b = provedor();
  await sendEmail(mensagem, { env: { RESEND_API_KEY: "chave", RESEND_FROM_EMAIL: "   " }, fetchImpl: b.fetchImpl });
  assert.equal(b.chamadas[0].enviado.from, REMETENTE_PADRAO);
});

test("sem RESEND_API_KEY recusa antes de chamar o provedor", async () => {
  const { chamadas, fetchImpl } = provedor();
  await assert.rejects(() => sendEmail(mensagem, { env: {}, fetchImpl }), /RESEND_API_KEY/);
  assert.equal(chamadas.length, 0);
});

test("manda a chave no cabeçalho e repassa destinatário, assunto, corpo e anexos", async () => {
  const { chamadas, fetchImpl } = provedor();
  const anexos = [{ filename: "a.txt", content: "QQ==" }];
  const r = await sendEmail({ ...mensagem, attachments: anexos }, { env: { RESEND_API_KEY: "chave" }, fetchImpl });
  assert.deepEqual(r, { id: "msg_1" });
  assert.equal(chamadas[0].opcoes.headers.Authorization, "Bearer chave");
  assert.equal(chamadas[0].enviado.to, mensagem.to);
  assert.equal(chamadas[0].enviado.subject, mensagem.subject);
  assert.equal(chamadas[0].enviado.html, mensagem.html);
  assert.deepEqual(chamadas[0].enviado.attachments, anexos);
});

test("resposta de erro do provedor vira exceção com o status (o chamador mostra o aviso)", async () => {
  const { fetchImpl } = provedor({ status: 422, corpo: { message: "invalido" } });
  await assert.rejects(() => sendEmail(mensagem, { env: { RESEND_API_KEY: "chave" }, fetchImpl }), /422/);
});

test("e-mail da nota: assunto fixo, nome escapado e XML sempre anexado; PDF só quando existe", async () => {
  const comPdf = provedor();
  await enviarEmailNotaFiscal(
    { paraEmail: "paciente@example.invalid", pacienteNome: "<b>Fulano</b>", xmlBase64: "WE1M", pdfBase64: "UERG" },
    { env: { RESEND_API_KEY: "chave" }, fetchImpl: comPdf.fetchImpl },
  );
  const enviado = comPdf.chamadas[0].enviado;
  assert.equal(enviado.to, "paciente@example.invalid");
  assert.equal(enviado.subject, "Sua Nota Fiscal de Servico (NFS-e)");
  assert.ok(enviado.html.includes("&lt;b&gt;Fulano&lt;/b&gt;"));
  assert.ok(!enviado.html.includes("<b>Fulano</b>"));
  assert.deepEqual(enviado.attachments.map((a) => a.filename), ["nota-fiscal.xml", "nota-fiscal.pdf"]);

  const semPdf = provedor();
  await enviarEmailNotaFiscal(
    { paraEmail: "paciente@example.invalid", pacienteNome: "Fulano", xmlBase64: "WE1M" },
    { env: { RESEND_API_KEY: "chave" }, fetchImpl: semPdf.fetchImpl },
  );
  assert.deepEqual(semPdf.chamadas[0].enviado.attachments.map((a) => a.filename), ["nota-fiscal.xml"]);
});
