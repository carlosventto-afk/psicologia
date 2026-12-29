import { createAdminClient } from "@/lib/supabase/admin";
import { enviarEmailResend, EMAIL_ADMIN } from "@/lib/email/resend";
import { PLANOS } from "@/lib/planos";
import { atualizacaoPorEvento, chavesDeBusca, localizarUsuario } from "@/lib/assinatura-webhook";

export async function POST(request) {
  const token = request.headers.get("asaas-access-token");
  if (!token || token !== process.env.ASAAS_WEBHOOK_TOKEN) {
    return new Response("Não autorizado.", { status: 401 });
  }

  const evento = await request.json();
  const admin = createAdminClient();

  const usuario = await localizarUsuario(admin, chavesDeBusca(evento));

  const { error: erroInsert } = await admin.from("EventoAssinatura").insert({
    usuario: usuario?.id ?? null,
    asaas_event_id: evento.id,
    tipo: evento.event,
    payload: evento,
  });

  if (erroInsert) {
    // Evento duplicado (unique constraint em asaas_event_id) -> ja
    // processado antes, ignora sem tratar como falha (entrega "pelo menos
    // uma vez" do Asaas pode repetir o mesmo evento).
    if (erroInsert.code === "23505") {
      return new Response("OK (evento duplicado, ignorado).", { status: 200 });
    }
    console.error("Falha ao registrar EventoAssinatura:", erroInsert);
    return new Response("Erro ao registrar evento.", { status: 500 });
  }

  if (!usuario) {
    return new Response("OK (assinatura não encontrada).", { status: 200 });
  }

  const atualizacao = atualizacaoPorEvento(evento, usuario);
  let erroAtualizacao = null;

  if (atualizacao) {
    // Melhor esforço: notificação pro ADM nunca deve fazer o Asaas
    // reenviar o webhook (só reenvia em resposta não-2xx) -- se o Resend
    // falhar, a atualização de plano abaixo já foi persistida, só a
    // notificação que fica pra trás.
    if (atualizacao.plano_pago && usuario.plano_pretendido) {
      const nomePlano = PLANOS[usuario.plano_pretendido]?.nome ?? usuario.plano_pretendido;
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

    const { error } = await admin.from("Usuarios").update(atualizacao).eq("id", usuario.id);
    erroAtualizacao = error;
  }

  if (erroAtualizacao) {
    // A linha de EventoAssinatura já foi gravada com o default
    // (processado_com_sucesso = true) -- corrige aqui pra registrar que a
    // atualização em Usuarios falhou, senão a tabela de auditoria fica
    // afirmando sucesso num evento que não aplicou a mudança de plano.
    await admin
      .from("EventoAssinatura")
      .update({ processado_com_sucesso: false, mensagem_erro: erroAtualizacao.message })
      .eq("asaas_event_id", evento.id);

    // Responde com erro (não 200) só pra este caso -- a atualização em
    // Usuarios falhou de verdade (ex.: erro transitório de banco) e o Asaas
    // só reenvia o evento quando a resposta não é 2xx. Os outros retornos
    // 200 (evento duplicado, assinatura não encontrada, evento não
    // reconhecido) continuam como estavam, pois não representam falha.
    return new Response("Erro ao atualizar plano do usuário.", { status: 500 });
  }

  return new Response("OK", { status: 200 });
}
