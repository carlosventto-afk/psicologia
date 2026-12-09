import { createClient } from "@/lib/supabase/server";
import { contentDispositionAnexo } from "@/lib/nfse-documentos";
import { nomeArquivoXmlEnviado, podeBaixarXmlEnviado } from "@/lib/nota-rejeicao";

// XML da DPS enviada à SEFIN, para notas rejeitadas ou pendentes (diagnóstico).
//   GET ?id=75 -> o XML como anexo
// Autenticado pela sessão; a RLS de NotaFiscal só devolve notas do dono (ou admin).
// Notas autorizadas/canceladas usam /api/notas-fiscais/download (XML da NFS-e).

const TEXTO = { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" };
const resposta = (status, mensagem) => new Response(mensagem, { status, headers: TEXTO });

export async function GET(request) {
  const bruto = request.nextUrl.searchParams.get("id") ?? "";
  const id = /^\d+$/.test(bruto) ? Number(bruto) : 0;
  if (!(id > 0)) return resposta(400, "Nota inválida.");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return resposta(401, "Não autorizado.");

  const { data: nota, error } = await supabase
    .from("NotaFiscal")
    .select("id, status, serie, numero, xml_dps")
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error(`NFS-e: falha ao carregar o XML enviado da nota ${id}: ${error.message}`);
    return resposta(500, "Não foi possível carregar a nota agora.");
  }
  if (!podeBaixarXmlEnviado(nota)) return resposta(404, "XML enviado não disponível para esta nota.");

  return new Response(nota.xml_dps, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Content-Disposition": contentDispositionAnexo(nomeArquivoXmlEnviado(nota)),
      "Cache-Control": "private, no-store",
    },
  });
}
