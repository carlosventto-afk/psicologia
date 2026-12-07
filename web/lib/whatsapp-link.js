// Link que abre a conversa do WhatsApp com a mensagem já escrita. Sem imports:
// também roda no navegador (a tela da cobrança monta o link com o texto atual).
export function linkWhatsApp({ telefone, texto }) {
  const numero = String(telefone ?? "").replace(/\D/g, "");
  if (!numero) return null;
  return `https://wa.me/${numero}?text=${encodeURIComponent(String(texto ?? ""))}`;
}
