// Decisao pura do webhook do Asaas: sem banco, sem env, sem e-mail.
// A rota aplica o resultado em "Usuarios".

const FORMAS_DE_PAGAMENTO = ["CREDIT_CARD", "BOLETO", "PIX", "UNDEFINED"];

const COLUNAS_USUARIO =
  "id, nome, email, plano_pago, plano_pretendido, plano_pretendido_a_partir_de, asaas_subscription_id, asaas_customer_id, asaas_checkout_id, asaas_checkout_plano";

// checkoutSession: os objetos payment e subscription criados pelo checkout hospedado
// carregam o id do nosso checkout (verificado na API do sandbox; confirmar no 1o webhook real).
export function chavesDeBusca(evento) {
  return {
    subscription: evento?.payment?.subscription ?? evento?.subscription?.id ?? null,
    checkout:
      evento?.checkout?.id ?? evento?.payment?.checkoutSession ?? evento?.subscription?.checkoutSession ?? null,
  };
}

// Devolve as colunas de "Usuarios" a atualizar, ou null quando nao ha acao.
export function atualizacaoPorEvento(evento, usuario, agora = new Date()) {
  switch (evento?.event) {
    case "PAYMENT_CONFIRMED":
    case "PAYMENT_RECEIVED": {
      // Cartao: PAYMENT_CONFIRMED ja tratou o pagamento. PAYMENT_RECEIVED chega
      // dias depois (liquidacao) e reativaria quem ja ficou inadimplente.
      if (evento.event === "PAYMENT_RECEIVED" && evento.payment?.billingType === "CREDIT_CARD") return null;

      // Primeira cobranca do cartao: o plano vem da intencao gravada no checkout.
      // O id da assinatura pode ja estar salvo (SUBSCRIPTION_CREATED/CHECKOUT_PAID
      // chegam antes), entao o criterio e' a intencao + pagamento por cartao.
      const planoDoCheckout =
        usuario.asaas_checkout_plano && evento.payment?.billingType === "CREDIT_CARD"
          ? usuario.asaas_checkout_plano
          : null;
      const planoLiberado = planoDoCheckout ?? usuario.plano_pretendido;
      const pendenciaLiberada =
        planoLiberado &&
        (planoDoCheckout ||
          !usuario.plano_pretendido_a_partir_de ||
          new Date(usuario.plano_pretendido_a_partir_de) <= agora);

      // Pagamento confirmado encerra qualquer teste de plano em andamento.
      const atualizacao = {
        assinatura_status: "ativa",
        assinatura_vencida_em: null,
        teste_plano: null,
        teste_expira_em: null,
        teste_aviso_enviado_em: null,
        asaas_checkout_id: null,
        asaas_checkout_plano: null,
      };

      if (pendenciaLiberada) {
        atualizacao.plano = planoLiberado;
        atualizacao.plano_pago = planoLiberado;
        atualizacao.plano_pretendido = null;
        atualizacao.plano_pretendido_a_partir_de = null;
      } else if (usuario.plano_pago) {
        atualizacao.plano = usuario.plano_pago;
      }

      const subscription = evento.payment?.subscription;
      if (subscription && !usuario.asaas_subscription_id) {
        atualizacao.asaas_subscription_id = subscription;
      }
      // O cliente nasce no Asaas junto com o pagamento no checkout hospedado.
      if (evento.payment?.customer && !usuario.asaas_customer_id) {
        atualizacao.asaas_customer_id = evento.payment.customer;
      }
      // A coluna tem CHECK; valor inesperado faria o update falhar para sempre.
      if (FORMAS_DE_PAGAMENTO.includes(evento.payment?.billingType)) {
        atualizacao.assinatura_forma_pagamento = evento.payment.billingType;
      }
      return atualizacao;
    }

    case "PAYMENT_OVERDUE":
      return { assinatura_status: "inadimplente", assinatura_vencida_em: agora.toISOString() };

    case "CHECKOUT_EXPIRED":
    case "CHECKOUT_CANCELED":
      if (usuario.asaas_subscription_id) return null;
      // So a intencao do cartao: um downgrade agendado (plano_pretendido) nao e' tocado.
      return { asaas_checkout_id: null, asaas_checkout_plano: null };

    case "SUBSCRIPTION_CREATED": {
      // Sem pagamento junto, so vale para quem tem checkout aberto (o cartao).
      const id = evento.subscription?.id ?? null;
      if (!id || usuario.asaas_subscription_id || !usuario.asaas_checkout_id) return null;
      const customer = evento.subscription?.customer;
      return {
        asaas_subscription_id: id,
        ...(customer && !usuario.asaas_customer_id && { asaas_customer_id: customer }),
      };
    }

    case "CHECKOUT_PAID": {
      const id = evento.subscription?.id ?? evento.checkout?.subscription ?? evento.payment?.subscription ?? null;
      if (!id || usuario.asaas_subscription_id) return null;
      return { asaas_subscription_id: id };
    }

    default:
      return null;
  }
}

// Filtros extras do UPDATE em "Usuarios" (alem do id): o encerramento do checkout
// so vale se o checkout gravado ainda e' o do evento (pode ter aberto outro).
export function filtrosDaAtualizacao(evento) {
  if ((evento?.event === "CHECKOUT_EXPIRED" || evento?.event === "CHECKOUT_CANCELED") && evento.checkout?.id) {
    return { asaas_checkout_id: evento.checkout.id };
  }
  return {};
}

// Acha o profissional do evento: pela assinatura ja gravada, depois pelo checkout
// aberto (o id do checkout e' unico e so existe na linha de quem o abriu).
export async function localizarUsuario(admin, chaves) {
  for (const [coluna, valor] of [
    ["asaas_subscription_id", chaves.subscription],
    ["asaas_checkout_id", chaves.checkout],
  ]) {
    if (!valor) continue;
    const { data, error } = await admin.from("Usuarios").select(COLUNAS_USUARIO).eq(coluna, valor).maybeSingle();
    if (error) throw error;
    if (data) return data;
  }
  return null;
}

// Processa um evento inteiro: localiza, registra em EventoAssinatura, aplica em
// Usuarios. Devolve { status, mensagem, usuario, atualizacao, aplicou } e a rota
// so traduz em Response + e-mail. "admin" e' o cliente do Supabase (injetado).
// Retentativa: o registro nasce com processado_com_sucesso = false e so vira true
// depois que a atualizacao em Usuarios deu certo; um evento repetido que ficou
// false e' reprocessado, um que ficou true e' ignorado.
export async function processarEventoAssinatura(admin, evento, { agora = new Date() } = {}) {
  let usuario;
  try {
    usuario = await localizarUsuario(admin, chavesDeBusca(evento));
  } catch (err) {
    console.error("Falha ao localizar usuario do evento:", err);
    return { status: 500, mensagem: "Erro ao localizar assinatura." };
  }

  const { error: erroInsert } = await admin.from("EventoAssinatura").insert({
    usuario: usuario?.id ?? null,
    asaas_event_id: evento.id,
    tipo: evento.event,
    payload: evento,
    processado_com_sucesso: false,
  });

  if (erroInsert) {
    if (erroInsert.code !== "23505") {
      console.error("Falha ao registrar EventoAssinatura:", erroInsert);
      return { status: 500, mensagem: "Erro ao registrar evento." };
    }
    // Duplicado: so ignora se a tentativa anterior chegou ao fim.
    const { data: existente, error: erroBusca } = await admin
      .from("EventoAssinatura")
      .select("processado_com_sucesso")
      .eq("asaas_event_id", evento.id)
      .maybeSingle();
    if (erroBusca || !existente) {
      return { status: 500, mensagem: "Erro ao conferir evento duplicado." };
    }
    if (existente.processado_com_sucesso) {
      return { status: 200, mensagem: "OK (evento duplicado, ignorado)." };
    }
  }

  // Se nao der para registrar o desfecho, responde 500: o Asaas reenvia e o
  // registro (ainda false) faz o evento ser reprocessado.
  const marcar = async (valores) => {
    const { error } = await admin.from("EventoAssinatura").update(valores).eq("asaas_event_id", evento.id);
    if (error) console.error("Falha ao atualizar EventoAssinatura:", error);
    return error ?? null;
  };
  const falhaAoMarcar = { status: 500, mensagem: "Erro ao registrar o desfecho do evento." };

  if (!usuario) {
    if (await marcar({ processado_com_sucesso: true, mensagem_erro: null })) return falhaAoMarcar;
    return { status: 200, mensagem: "OK (assinatura não encontrada)." };
  }

  const atualizacao = atualizacaoPorEvento(evento, usuario, agora);
  if (!atualizacao) {
    if (await marcar({ processado_com_sucesso: true, mensagem_erro: null })) return falhaAoMarcar;
    return { status: 200, mensagem: "OK", usuario, atualizacao: null, aplicou: false };
  }

  let consulta = admin.from("Usuarios").update(atualizacao).eq("id", usuario.id);
  for (const [coluna, valor] of Object.entries(filtrosDaAtualizacao(evento))) {
    consulta = consulta.eq(coluna, valor);
  }
  const { error: erroAtualizacao } = await consulta;

  if (erroAtualizacao) {
    await marcar({ processado_com_sucesso: false, mensagem_erro: erroAtualizacao.message });
    // Nao-2xx: o Asaas reenvia o evento e o registro false deixa reprocessar.
    return { status: 500, mensagem: "Erro ao atualizar plano do usuário." };
  }

  if (await marcar({ processado_com_sucesso: true, mensagem_erro: null })) return falhaAoMarcar;
  return { status: 200, mensagem: "OK", usuario, atualizacao, aplicou: true };
}
