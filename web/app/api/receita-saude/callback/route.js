import { createAdminClient } from "@/lib/supabase/admin";
import { baixarPdfDaRebots, identificarAmbienteDoToken, tratarCallback } from "@/lib/receita-saude/callback";

// Callback da Rebots (emissão e cancelamento de recibos do Receita Saúde). Sem sessão de
// usuário: autentica pelo token que registramos na Rebots (cabeçalho Authorization, puro ou
// "Bearer ..."), cujo valor também diz de qual ambiente (sandbox ou produção) é a chamada.
//
// A Rebots repete o callback por até 48 h até receber HTTP 200. Por isso o que nunca poderá
// ser processado responde 200 e só falha passageira (PDF que não baixou, erro de banco)
// responde 500. Nunca registrar o token nem o conteúdo do PDF.

export async function POST(request) {
  const ambiente = identificarAmbienteDoToken(request.headers.get("authorization"));
  if (!ambiente) return new Response("Não autorizado.", { status: 401 });

  let corpo;
  try {
    corpo = await request.json();
  } catch {
    return Response.json({ ok: false, erro: "Corpo inválido: não é JSON." }, { status: 400 });
  }
  if (!corpo || typeof corpo !== "object" || !corpo.data || typeof corpo.data !== "object") {
    return Response.json({ ok: false, erro: "Corpo inválido: sem data." }, { status: 400 });
  }

  let resultado;
  try {
    resultado = await tratarCallback(createAdminClient(), corpo, { ambiente, baixarPdf: baixarPdfDaRebots });
  } catch (erro) {
    // Falha inesperada: 500 para a Rebots repetir o callback.
    console.error(`[receita-saude/callback] falha inesperada: ${erro?.message ?? erro}`);
    return Response.json({ ok: false, resultado: "falhou" }, { status: 500 });
  }

  console.info(
    `[receita-saude/callback] recibo ${resultado.reciboId ?? "?"} (${resultado.acao ?? "?"}, ambiente ${ambiente}): ${resultado.resultado}`,
  );

  // A entrega do recibo ao paciente depois do 200 é ligada na Tarefa 10, com
  // resultado.reciboId, resultado.acao e resultado.sucesso.
  return Response.json({ ok: resultado.status === 200, resultado: resultado.resultado }, { status: resultado.status });
}
