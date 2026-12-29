import { createAdminClient } from "@/lib/supabase/admin";
import { enviarEmailResend, EMAIL_ADMIN } from "@/lib/email/resend";
import { PLANOS } from "@/lib/planos";
import { processarEventoAssinatura } from "@/lib/assinatura-webhook";

const PRECOS = Object.fromEntries(Object.values(PLANOS).map((p) => [p.id, p.preco]));

export async function POST(request) {
  const token = request.headers.get("asaas-access-token");
  if (!token || token !== process.env.ASAAS_WEBHOOK_TOKEN) {
    return new Response("Não autorizado.", { status: 401 });
  }

  const evento = await request.json();
  const admin = createAdminClient();

  // Toda a decisao (duplicado, retentativa, update) fica em processarEventoAssinatura,
  // testada com um admin falso. Respostas nao-2xx fazem o Asaas reenviar o evento.
  const resultado = await processarEventoAssinatura(admin, evento, { precos: PRECOS });

  // Melhor esforço: a notificação pro ADM nunca deve fazer o Asaas reenviar o
  // webhook; a atualização de plano já foi persistida.
  const { usuario, atualizacao } = resultado;
  if (resultado.aplicou && atualizacao.plano_pago) {
    const nomePlano = PLANOS[atualizacao.plano_pago]?.nome ?? atualizacao.plano_pago;
    enviarEmailResend({
      to: EMAIL_ADMIN,
      subject: `Contrato fechado: ${usuario.nome} — ${nomePlano}`,
      html: `<p>Assinatura confirmada no PsiAgente.</p>
          <p><strong>Profissional:</strong> ${usuario.nome}</p>
          <p><strong>E-mail:</strong> ${usuario.email}</p>
          <p><strong>Plano:</strong> ${nomePlano}</p>
          <p><strong>Valor pago:</strong> R$ ${evento.payment?.value}</p>
          <p><strong>Forma de pagamento:</strong> ${evento.payment?.billingType ?? "não informado"}</p>`,
    }).catch(() => {});
  }

  return new Response(resultado.mensagem, { status: resultado.status });
}
