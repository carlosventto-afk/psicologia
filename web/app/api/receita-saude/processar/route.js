import { createHash, timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { enviarEmailResend } from "@/lib/email/resend";
import { listarLinhasParaRecibo } from "@/lib/data/carne-leao";
import { hojeISO } from "@/lib/periodo-agenda";
import { criarAcessoPermitido } from "@/lib/receita-saude/acesso";
import { ambienteDaApi, criarClienteDoAmbiente } from "@/lib/receita-saude/ambiente";
import { executarVarredura } from "@/lib/receita-saude/varredura";

// Varredura horária do Receita Saúde (n8n). Cria e envia à Rebots os recibos que o gatilho do app
// não pegou, reentrega os emitidos e alerta o profissional por e-mail (uma vez por recibo, ver
// alertada_em). NUNCA reemite recibo em erro: o reenvio corrigível é ação do profissional.
// Autentica pelo header x-cron-secret. Nunca registrar o segredo, o token da Rebots nem o PDF.

// Compara em tempo constante (resumos de mesmo tamanho).
function segredoConfere(recebido, esperado) {
  if (!recebido || !esperado) return false;
  const a = createHash("sha256").update(recebido).digest();
  const b = createHash("sha256").update(esperado).digest();
  return timingSafeEqual(a, b);
}

export async function POST(request) {
  if (!segredoConfere(request.headers.get("x-cron-secret"), process.env.RECEITA_SAUDE_CRON_SECRET)) {
    return new Response("Não autorizado.", { status: 401 });
  }

  const admin = createAdminClient();
  const agora = new Date();

  // Sem as variáveis da Rebots a criação e o envio são pulados, mas a entrega e os alertas dos
  // recibos que já existem seguem. A mensagem do erro só cita nomes de variáveis, nunca valores.
  let cliente = null;
  let ambiente = null;
  try {
    cliente = criarClienteDoAmbiente({ supabase: admin });
    ambiente = ambienteDaApi(process.env.REBOTS_API_URL);
  } catch (erro) {
    cliente = null;
    ambiente = null;
    console.error(`[receita-saude/processar] Rebots sem configuração: ${erro?.message ?? erro}`);
  }

  try {
    const resumo = await executarVarredura(admin, {
      cliente,
      ambiente,
      agora,
      hoje: hojeISO(agora),
      // Plano com Carnê-Leão e emissor liberado: sem isso a varredura não cria nem envia recibo (R25).
      acessoPermitido: criarAcessoPermitido(admin),
      listarLinhas: (owner) => (periodo) => listarLinhasParaRecibo(periodo, { supabase: admin, ownerId: owner }),
      // enviarEmailResend devolve { error } em vez de lançar; a varredura trata a falha (a fila de
      // e-mails falhados já guardou a mensagem) e grava alertada_em mesmo assim.
      enviarAlerta: async ({ para, subject, html }) => {
        const resposta = await enviarEmailResend({ to: para, subject, html });
        if (resposta?.error) throw resposta.error;
      },
    });
    return Response.json(resumo);
  } catch (erro) {
    console.error(`[receita-saude/processar] falha inesperada: ${erro?.message ?? erro}`);
    return Response.json({ ok: false, erro: "Falha inesperada na varredura." }, { status: 500 });
  }
}
