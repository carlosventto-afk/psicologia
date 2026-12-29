"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { buscarUsuarioAtual } from "@/lib/data/usuario";
import { PLANOS } from "@/lib/planos";
import { cpfValido } from "@/lib/carne-leao-txt";
import {
  criarClienteAsaas,
  criarAssinaturaAsaas,
  buscarAssinaturaAsaas,
  buscarPrimeiroPagamentoAssinatura,
  atualizarAssinaturaAsaas,
  cancelarAssinaturaAsaas,
  criarCheckoutRecorrenteAsaas,
  cancelarCheckoutAsaas,
  erroAsaasJaEncerrado,
  erroAsaasJaPago,
} from "@/lib/asaas";
import { temAssinaturaViva } from "@/lib/assinatura-viva";

// Cancela o checkout aberto; devolve { error } (mensagem em português) ou null.
// Já encerrado/inexistente conta como sucesso; já pago pede para aguardar; o resto aborta.
async function cancelarCheckoutAberto(checkoutId) {
  try {
    await cancelarCheckoutAsaas(checkoutId);
  } catch (err) {
    if (erroAsaasJaPago(err)) {
      return { error: "Seu pagamento está sendo processado; aguarde alguns minutos." };
    }
    if (!erroAsaasJaEncerrado(err)) {
      return { error: "Não foi possível cancelar seu pagamento anterior em aberto. Tente novamente." };
    }
  }
  return null;
}

// CPF válido + cliente no Asaas (cria se faltar). Compartilhado por escolherPlano
// e escolherPlanoCartao. Devolve { error } ou { customerId }.
async function garantirClienteAsaas(usuario) {
  if (!cpfValido(usuario.cpf)) {
    return { error: "Cadastre seu CPF em Meus Dados antes de assinar um plano." };
  }

  if (usuario.asaas_customer_id) return { customerId: usuario.asaas_customer_id };

  try {
    const cliente = await criarClienteAsaas({ nome: usuario.nome, cpf: usuario.cpf });
    return { customerId: cliente.id };
  } catch (err) {
    return { error: "Não foi possível criar seu cadastro de cobrança. Tente novamente." };
  }
}

// As colunas plano_pretendido / plano_pretendido_a_partir_de / asaas_customer_id /
// asaas_subscription_id / assinatura_status são protegidas por GRANT/REVOKE de
// coluna, não RLS (ver migration 20260827000001_add_assinatura_usuarios.sql):
// UPDATE foi revogado a nível de tabela pro role `authenticated` e devolvido
// via GRANT explícito só nas colunas de cadastro (não nas de cobrança) — só
// service_role escreve essas colunas. Aqui não precisa de um check explícito
// de role: `usuario` vem de buscarUsuarioAtual(), que já resolve o id a partir
// de auth.getUser() da sessão atual, então todo `.eq("id", usuario.id)` abaixo
// sempre aponta pra própria linha de quem está logado — nunca um id vindo de
// input do cliente.
export async function escolherPlano(planoAlvo, prevState, formData) {
  const usuario = await buscarUsuarioAtual();
  const admin = createAdminClient();

  // Ver temAssinaturaViva (compartilhado com a pagina /assinatura).
  const assinaturaViva = temAssinaturaViva(usuario);

  // Um profissional inadimplente tem usuario.plano rebaixado pra "gratis",
  // mas ainda pode ter uma assinatura viva no Asaas pra cancelar -- nesse
  // caso não bloqueia com "você já está nesse plano", deixa prosseguir pro
  // cancelamento.
  // Teste de plano (liberação temporária pelo admin): o plano atual é
  // temporário, então escolher o mesmo plano é contratá-lo de verdade.
  const emTeste = Boolean(usuario.teste_plano);

  if (!emTeste && planoAlvo === usuario.plano && !(planoAlvo === "gratis" && assinaturaViva)) {
    return { error: "Você já está nesse plano." };
  }

  if (!assinaturaViva) {
    if (planoAlvo === "gratis" && emTeste) {
      // Encerra o teste voluntariamente: volta pro Grátis agora.
      const { error: erroEncerrar } = await admin
        .from("Usuarios")
        .update({
          plano: "gratis",
          teste_plano: null,
          teste_expira_em: null,
          teste_aviso_enviado_em: null,
        })
        .eq("id", usuario.id);

      if (erroEncerrar) {
        return { error: "Não foi possível encerrar o teste. Tente novamente." };
      }

      // Auditoria: melhor esforço, não desfaz o encerramento se falhar.
      await admin.from("EventoAssinatura").insert({
        usuario: usuario.id,
        asaas_event_id: `teste_encerrado:${usuario.id}:${Date.now()}`,
        tipo: "teste_encerrado",
        payload: { origem: "usuario", plano_teste: usuario.teste_plano },
      });

      revalidatePath("/assinatura");
      revalidatePath("/painel", "layout");
      return { sucesso: "Seu teste foi encerrado. Você voltou para o plano Grátis." };
    }

    if (planoAlvo === "gratis") {
      return { error: "Você já está no plano Grátis." };
    }

    const cliente = await garantirClienteAsaas(usuario);
    if (cliente.error) return { error: cliente.error };
    const asaasCustomerId = cliente.customerId;

    // Checkout de cartao aberto e' abandonado ao ir para boleto/Pix: cancela no Asaas
    // (aborta se nao der, para nao haver duas cobrancas possiveis); as colunas sao limpas junto com a nova assinatura.
    if (usuario.asaas_checkout_id) {
      const falha = await cancelarCheckoutAberto(usuario.asaas_checkout_id);
      if (falha) return falha;
    }

    let assinatura;
    try {
      assinatura = await criarAssinaturaAsaas({
        customerId: asaasCustomerId,
        value: PLANOS[planoAlvo].preco,
        description: `PsiAgente — ${PLANOS[planoAlvo].nome}`,
      });
    } catch (err) {
      return { error: "Não foi possível iniciar a assinatura. Tente novamente." };
    }

    let primeiroPagamento = null;
    try {
      primeiroPagamento = await buscarPrimeiroPagamentoAssinatura(assinatura.id);
    } catch (err) {
      primeiroPagamento = null;
    }

    const linkPagamento = primeiroPagamento?.invoiceUrl;
    if (!linkPagamento) {
      return { error: "Não foi possível gerar o link de pagamento. Tente novamente." };
    }

    const { error } = await admin
      .from("Usuarios")
      .update({
        asaas_customer_id: asaasCustomerId,
        asaas_subscription_id: assinatura.id,
        asaas_checkout_id: null,
        asaas_checkout_plano: null,
        plano_pretendido: planoAlvo,
        plano_pretendido_a_partir_de: null,
      })
      .eq("id", usuario.id);

    if (error) {
      return { error: "Não foi possível iniciar a assinatura. Tente novamente." };
    }

    redirect(linkPagamento);
  }

  let assinaturaAtual;
  try {
    assinaturaAtual = await buscarAssinaturaAsaas(usuario.asaas_subscription_id);
  } catch (err) {
    return { error: "Não foi possível consultar sua assinatura. Tente novamente." };
  }

  try {
    if (planoAlvo === "gratis") {
      await cancelarAssinaturaAsaas(usuario.asaas_subscription_id);
    } else {
      await atualizarAssinaturaAsaas(usuario.asaas_subscription_id, { value: PLANOS[planoAlvo].preco });
    }
  } catch (err) {
    return { error: "Não foi possível atualizar sua assinatura. Tente novamente." };
  }

  // Trial com checkout abandonado que escolhe Grátis: o teste termina junto.
  const encerrandoTeste = planoAlvo === "gratis" && emTeste;

  const dadosAtualizacao =
    planoAlvo === "gratis"
      ? {
          ...(encerrandoTeste && {
            plano: "gratis",
            teste_plano: null,
            teste_expira_em: null,
            teste_aviso_enviado_em: null,
          }),
          plano_pretendido: planoAlvo,
          plano_pretendido_a_partir_de: assinaturaAtual.nextDueDate,
          // Limpa o estado de assinatura pra que uma futura tentativa de
          // assinar de novo não caia na checagem de "assinatura viva" e tente
          // buscar no Asaas um id que já foi cancelado (404).
          assinatura_status: "cancelada",
          asaas_subscription_id: null,
        }
      : {
          plano_pretendido: planoAlvo,
          plano_pretendido_a_partir_de: assinaturaAtual.nextDueDate,
        };

  const { error } = await admin.from("Usuarios").update(dadosAtualizacao).eq("id", usuario.id);

  if (error) {
    return { error: "Não foi possível agendar a troca de plano. Tente novamente." };
  }

  if (encerrandoTeste) {
    // Auditoria: melhor esforço, não desfaz o encerramento se falhar.
    await admin.from("EventoAssinatura").insert({
      usuario: usuario.id,
      asaas_event_id: `teste_encerrado:${usuario.id}:${Date.now()}`,
      tipo: "teste_encerrado",
      payload: { origem: "usuario", plano_teste: usuario.teste_plano },
    });
    revalidatePath("/painel", "layout");
  }

  revalidatePath("/assinatura");
  const dataFormatada = new Date(`${assinaturaAtual.nextDueDate}T00:00:00`).toLocaleDateString("pt-BR");
  return { sucesso: `Sua mudança pra ${PLANOS[planoAlvo].nome} entra em vigor em ${dataFormatada}.` };
}

// Assinatura com cartão de crédito e cobrança automática (checkout recorrente do
// Asaas). Só para quem ainda não tem assinatura viva; quem já tem troca de plano
// pelo botão de escolherPlano. assinatura_forma_pagamento é gravada pelo webhook.
export async function escolherPlanoCartao(planoAlvo, prevState, formData) {
  const usuario = await buscarUsuarioAtual();
  const admin = createAdminClient();

  const plano = PLANOS[planoAlvo];
  if (!plano || plano.preco <= 0) {
    return { error: "Escolha um plano pago para assinar com cartão." };
  }

  const emTeste = Boolean(usuario.teste_plano);
  if (!emTeste && planoAlvo === usuario.plano) {
    return { error: "Você já está nesse plano." };
  }

  if (temAssinaturaViva(usuario)) {
    return { error: "Você já tem uma assinatura ativa. Use o botão do plano para trocar de plano." };
  }

  const cliente = await garantirClienteAsaas(usuario);
  if (cliente.error) return { error: cliente.error };

  // Restos de tentativas abandonadas: so segue se o Asaas confirma que nao ha mais
  // nada aberto (cancelado agora, ou ja inexistente/encerrado). Qualquer outra falha
  // aborta, para nao ficar com duas cobrancas possiveis.
  if (usuario.asaas_subscription_id) {
    try {
      await cancelarAssinaturaAsaas(usuario.asaas_subscription_id);
    } catch (err) {
      if (!erroAsaasJaEncerrado(err)) {
        return { error: "Não foi possível cancelar sua tentativa de assinatura anterior. Tente novamente." };
      }
    }
  }
  if (usuario.asaas_checkout_id) {
    const falha = await cancelarCheckoutAberto(usuario.asaas_checkout_id);
    if (falha) return falha;
  }

  const origem = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  const urlRetorno = `${origem}/assinatura`;

  let checkout;
  try {
    checkout = await criarCheckoutRecorrenteAsaas({
      customerId: cliente.customerId,
      value: plano.preco,
      nomeItem: `PsiAgente — ${plano.nome}`,
      descricao: `Assinatura mensal do plano ${plano.nome}`,
      urlSucesso: urlRetorno,
      urlCancelado: urlRetorno,
      urlExpirado: urlRetorno,
      referencia: String(usuario.id),
    });
  } catch (err) {
    return { error: "Não foi possível iniciar o pagamento com cartão. Tente novamente." };
  }

  if (!checkout?.link) {
    return { error: "Não foi possível gerar o link de pagamento. Tente novamente." };
  }

  const { error } = await admin
    .from("Usuarios")
    .update({
      asaas_customer_id: cliente.customerId,
      asaas_checkout_id: checkout.id,
      asaas_checkout_plano: planoAlvo,
      asaas_subscription_id: null,
    })
    .eq("id", usuario.id);

  if (error) {
    // O checkout ja existe no Asaas: melhor esforco para nao deixar link pagavel solto.
    try {
      await cancelarCheckoutAsaas(checkout.id);
    } catch (err) {
      // segue
    }
    return { error: "Não foi possível iniciar a assinatura. Tente novamente." };
  }

  redirect(checkout.link);
}
