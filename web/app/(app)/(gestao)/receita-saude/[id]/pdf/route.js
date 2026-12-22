import { createClient } from "@/lib/supabase/server";
import { idDoReciboNaRota } from "@/lib/receita-saude/tela-recibos";

// PDF do recibo do Receita Saúde: GET /receita-saude/<id>/pdf.
// Fica atrás da sessão (o proxy só deixa passar quem está logado; esta rota NÃO está em
// PUBLIC_PATHS) e lê o recibo pelo client da sessão: a RLS vale e o filtro por `owner` vale
// também para o administrador, que a RLS deixaria ler o de todos. Recibo de outro profissional,
// inexistente ou ainda sem PDF dá 404 (o mesmo texto: não revela se o id existe). O nome do arquivo
// usa só o número do recibo: nada do paciente ou do pagador.

const TEXTO = { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" };
const resposta = (status, mensagem) => new Response(mensagem, { status, headers: TEXTO });
const NAO_ENCONTRADO = "Recibo não encontrado ou ainda sem PDF.";

export async function GET(_request, { params }) {
  const { id: idDaRota } = await params;
  const id = idDoReciboNaRota(idDaRota);
  if (id === null) return resposta(404, NAO_ENCONTRADO);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return resposta(401, "Não autorizado.");

  const { data, error } = await supabase
    .from("ReciboReceitaSaude")
    .select("pdf_base64")
    .eq("id", id)
    .eq("owner", user.id)
    .maybeSingle();
  if (error) {
    console.error(`[receita-saude/pdf] recibo ${id}: ${error.message}`);
    return resposta(500, "Não foi possível carregar o PDF agora. Tente de novo em instantes.");
  }
  if (!data?.pdf_base64) return resposta(404, NAO_ENCONTRADO);

  const bytes = Buffer.from(data.pdf_base64, "base64");
  if (bytes.length === 0) return resposta(404, NAO_ENCONTRADO);

  return new Response(bytes, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="recibo-saude-${id}.pdf"`,
      "Content-Length": String(bytes.length),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
