// Envio do e-mail de cobrança pela API do Resend.
//
// Diferente de enviarEmailResend (lib/email/resend.js), não enfileira a falha em
// EmailFalhado: aquela fila reenvia sozinha, e cobrança reenviada depois de paga
// seria um erro. A falha volta ao chamador, que a mostra e a registra.
const RESEND_PADRAO = "https://api.resend.com/emails";
const esperarPadrao = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Devolve { ok: true, id } ou { ok: false, status, erro } (status nulo = falha antes
// de uma resposta). Uma única repetição, após 1 segundo, se o provedor limitar (429).
// apiUrl só muda nos testes e no smoke, que usam um provedor falso.
export async function enviarEmailCobranca(
  { from, to, replyTo, subject, html, text },
  { fetchImpl = fetch, apiUrl = process.env.RESEND_API_URL || RESEND_PADRAO, apiKey = process.env.RESEND_API_KEY, esperar = esperarPadrao } = {},
) {
  if (!apiKey) return { ok: false, status: null, erro: "RESEND_API_KEY ausente" };

  const corpo = JSON.stringify({ from, to: [to], subject, html, text, ...(replyTo ? { reply_to: replyTo } : {}) });
  // Erro curto e sem a chave, que pode voltar citada na resposta do provedor.
  const limpar = (t) => String(t ?? "").split(apiKey).join("***").slice(0, 300);

  try {
    for (let tentativa = 0; ; tentativa += 1) {
      const resposta = await fetchImpl(apiUrl, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: corpo,
      });
      if (resposta.status === 429 && tentativa === 0) {
        await esperar(1000);
        continue;
      }
      if (resposta.ok) {
        const json = await resposta.json().catch(() => ({}));
        return { ok: true, id: json?.id ?? null };
      }
      const detalhe = await resposta.text().catch(() => "");
      return { ok: false, status: resposta.status, erro: limpar(`Resend respondeu ${resposta.status}: ${detalhe}`) };
    }
  } catch (erro) {
    return { ok: false, status: null, erro: limpar(erro?.message ?? erro) };
  }
}
