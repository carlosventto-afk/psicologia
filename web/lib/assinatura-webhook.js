// Decisao pura do webhook do Asaas: sem banco, sem env, sem e-mail.
// A rota aplica o resultado em "Usuarios".

export function chavesDeBusca(evento) {
  return {
    subscription: evento?.payment?.subscription ?? evento?.subscription?.id ?? null,
    customer: evento?.payment?.customer ?? null,
    checkout: evento?.checkout?.id ?? null,
  };
}

// Devolve as colunas de "Usuarios" a atualizar, ou null quando nao ha acao.
export function atualizacaoPorEvento(evento, usuario, agora = new Date()) {
  switch (evento?.event) {
    case "PAYMENT_CONFIRMED":
    case "PAYMENT_RECEIVED": {
      const pendenciaLiberada =
        usuario.plano_pretendido &&
        (!usuario.plano_pretendido_a_partir_de || new Date(usuario.plano_pretendido_a_partir_de) <= agora);

      // Pagamento confirmado encerra qualquer teste de plano em andamento.
      const atualizacao = {
        assinatura_status: "ativa",
        assinatura_vencida_em: null,
        teste_plano: null,
        teste_expira_em: null,
        teste_aviso_enviado_em: null,
        asaas_checkout_id: null,
      };

      if (pendenciaLiberada) {
        atualizacao.plano = usuario.plano_pretendido;
        atualizacao.plano_pago = usuario.plano_pretendido;
        atualizacao.plano_pretendido = null;
        atualizacao.plano_pretendido_a_partir_de = null;
      } else if (usuario.plano_pago) {
        atualizacao.plano = usuario.plano_pago;
      }

      const subscription = evento.payment?.subscription;
      if (subscription && !usuario.asaas_subscription_id) {
        atualizacao.asaas_subscription_id = subscription;
      }
      if (evento.payment?.billingType) {
        atualizacao.assinatura_forma_pagamento = evento.payment.billingType;
      }
      return atualizacao;
    }

    case "PAYMENT_OVERDUE":
      return { assinatura_status: "inadimplente", assinatura_vencida_em: agora.toISOString() };

    case "CHECKOUT_EXPIRED":
    case "CHECKOUT_CANCELED":
      if (usuario.asaas_subscription_id) return null;
      return { asaas_checkout_id: null, plano_pretendido: null, plano_pretendido_a_partir_de: null };

    case "CHECKOUT_PAID":
    case "SUBSCRIPTION_CREATED": {
      const id = evento.subscription?.id ?? evento.checkout?.subscription ?? evento.payment?.subscription ?? null;
      if (!id || usuario.asaas_subscription_id) return null;
      return { asaas_subscription_id: id };
    }

    default:
      return null;
  }
}
