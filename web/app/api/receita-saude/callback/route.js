import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { baixarPdfDaRebots, identificarAmbienteDoToken, tratarCallback } from "@/lib/receita-saude/callback";
import { entregarRecibo, entregaDevidaAposCallback } from "@/lib/receita-saude/entrega";

// Callback da Rebots (emissão e cancelamento de recibos do Receita Saúde). Sem sessão de
// usuário: autentica pelo token que registramos na Rebots (cabeçalho Authorization, puro ou
// "Bearer ..."), cujo valor também diz de qual ambiente (sandbox ou produção) é a chamada.
//
// A Rebots repete o callback por até 48 h até receber HTTP 200. Por isso o que nunca poderá
// ser processado responde 200 e só falha passageira (PDF que não baixou, erro de banco)
// responde 500. Nunca registrar o token nem o conteúdo do PDF.
//
// A entrega do recibo ao pagador (e-mail, WhatsApp) e a cópia ao profissional rodam em after(),
// depois do 200, só quando ESTE callback aplicou uma emissão com sucesso (uma repetição da
// Rebots, "duplicado", não entrega de novo). Falha de entrega só vira log: nunca muda a resposta.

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

  let admin;
  let resultado;
  try {
    admin = createAdminClient();
    resultado = await tratarCallback(admin, corpo, { ambiente, baixarPdf: baixarPdfDaRebots });
  } catch (erro) {
    // Falha inesperada: 500 para a Rebots repetir o callback.
    console.error(`[receita-saude/callback] falha inesperada: ${erro?.message ?? erro}`);
    return Response.json({ ok: false, resultado: "falhou" }, { status: 500 });
  }

  console.info(
    `[receita-saude/callback] recibo ${resultado.reciboId ?? "?"} (${resultado.acao ?? "?"}, ambiente ${ambiente}): ${resultado.resultado}`,
  );

  if (entregaDevidaAposCallback(resultado)) {
    const reciboId = resultado.reciboId;
    after(async () => {
      try {
        const entrega = await entregarRecibo(admin, reciboId);
        console.info(
          `[receita-saude/callback] recibo ${reciboId}: entrega (e-mail ${entrega.email}, WhatsApp ${entrega.whatsapp}, cópia ${entrega.copia})`,
        );
      } catch (erro) {
        // entregarRecibo não lança; isto protege o after() de qualquer surpresa.
        console.error(`[receita-saude/callback] recibo ${reciboId}: falha na entrega: ${erro?.message ?? erro}`);
      }
    });
  }

  return Response.json({ ok: resultado.status === 200, resultado: resultado.resultado }, { status: resultado.status });
}
