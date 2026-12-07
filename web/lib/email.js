import { escaparHtml } from "./nota-fiscal.js";

// Primeira integracao de e-mail direta neste app (o item 9 usa um n8n
// externo, que nem esta implantado -- ver correcao na spec deste item).
const RESEND_API_URL = "https://api.resend.com/emails";

// Mesmo remetente dos outros e-mails do app (lib/email/resend.js). Producao nunca
// teve RESEND_FROM_EMAIL definido, e exigir a variavel deixava o e-mail da nota
// sempre falhando; ela continua valendo quando alguem a definir.
export const REMETENTE_PADRAO = "PsiAgente <no-reply@psiagente.com.br>";

// Segundo argumento so para os testes: ambiente e fetch injetaveis.
export async function sendEmail(
  { to, subject, html, attachments = [] },
  { env = process.env, fetchImpl = fetch } = {},
) {
  const apiKey = env.RESEND_API_KEY;
  if (!apiKey) {
    throw new Error("Resend nao configurado (RESEND_API_KEY ausente).");
  }
  const remetente = String(env.RESEND_FROM_EMAIL ?? "").trim() || REMETENTE_PADRAO;

  const resposta = await fetchImpl(RESEND_API_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from: remetente, to, subject, html, attachments }),
  });

  if (!resposta.ok) {
    const corpo = await resposta.text();
    throw new Error(`Falha ao enviar e-mail via Resend (${resposta.status}): ${corpo}`);
  }

  return resposta.json();
}

export async function enviarEmailNotaFiscal({ paraEmail, pacienteNome, xmlBase64, pdfBase64 }, opcoes) {
  const anexos = [{ filename: "nota-fiscal.xml", content: xmlBase64 }];
  if (pdfBase64) {
    anexos.push({ filename: "nota-fiscal.pdf", content: pdfBase64 });
  }

  return sendEmail(
    {
      to: paraEmail,
      subject: "Sua Nota Fiscal de Servico (NFS-e)",
      html: `<p>Ola, ${escaparHtml(pacienteNome)}.</p><p>Segue em anexo a Nota Fiscal de Servico referente ao seu atendimento.</p>`,
      attachments: anexos,
    },
    opcoes,
  );
}
