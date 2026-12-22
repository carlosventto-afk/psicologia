"use server";

// Ações do profissional no Receita Saúde automático (Rebots). Sem teste de unidade: dependem de
// sessão. Toda a decisão de regra está em web/lib/receita-saude (testada); aqui só se confere
// QUEM chama e se pode, e se liga as dependências reais.
//
// Porteiro único (obterContexto), na ordem: sessão -> plano com Carnê-Leão -> `liberado` (chave do
// administrador) -> ação. O dono vem SEMPRE da sessão, nunca do formData; as funções de emissao.js
// não conferem o dono, então toda ação sobre um recibo o lê antes, filtrado por `owner`. Escrita
// só com o client de serviço (o profissional apenas lê estas tabelas, por RLS). Nenhuma ação lança:
// falha esperada volta como { error }, sucesso como { mensagem } (formato do useActionState).
// Nada que a Rebots devolva é repassado ao navegador, nem o texto nem o código de erro: o cliente
// mascara o token e a master key, e a falha dela vira um texto fixo em português, escolhido pelo
// tipo da falha e pela operação (mensagem-falha.js). O detalhe vai só para o log do servidor.
//
// Contrato dos formulários (campos lidos de formData):
//   alterarModo              modo = "exportacao" | "rebots"
//   registrarDeclaracoes     procuracao, duas_etapas (caixas; marcada = "on")
//   aceitarTermo             aceito (caixa marcada); versao (opcional: a versão do termo que a
//                            tela mostrou, para recusar o aceite de um termo já substituído)
//   alterarEmissaoAutomatica emissao_automatica (caixa marcada ou "true" = ligada; ausente = desligada)
//   ativarEmissorAcao, desativarEmissorAcao, emitirAgora: sem campos
//   cancelarReciboAcao(reciboId, motivo), reenviarCorrigidoAcao(reciboId), emitirDeNovoAcao(reciboId),
//   reenviarEntregaAcao(reciboId): argumentos diretos (use .bind na tela)

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { PLANOS } from "@/lib/planos";
import { hojeISO } from "@/lib/periodo-agenda";
import { listarLinhasParaRecibo } from "@/lib/data/carne-leao";
import { criarAcessoPermitido } from "@/lib/receita-saude/acesso";
import { ambienteDaApi, criarClienteDoAmbiente } from "@/lib/receita-saude/ambiente";
import { OCUPACAO_PSICOLOGO, TERMO_VERSAO } from "@/lib/receita-saude/constantes";
import { cancelarRecibo, emitirDeNovo, enviarRecibo, reenviarCorrigido } from "@/lib/receita-saude/emissao";
import {
  checklistDoEmissor,
  emissorAtivoNoAmbiente,
  gerarIssuerCode,
  precisaNovoIssuer,
} from "@/lib/receita-saude/emissor";
import { entregarRecibo } from "@/lib/receita-saude/entrega";
import { mensagemDaFalha } from "@/lib/receita-saude/mensagem-falha";
import { processarProfissional } from "@/lib/receita-saude/processar";

const EMISSORES = "ReceitaSaudeEmissor";
const RECIBOS = "ReciboReceitaSaude";
// A Rebots não documenta um limite para o motivo; este só impede texto sem fim no banco.
const LIMITE_MOTIVO_CANCELAMENTO = 255;
// Colunas lidas para conferir o dono e o estado de um recibo antes de agir sobre ele.
const COLUNAS_RECIBO =
  "id, owner, status, ambiente, erro_reenviavel, data_pagamento, cpf_pagador, pagador_email, pagador_telefone";

const agora = () => new Date().toISOString();
const soDigitos = (valor) => String(valor ?? "").replace(/\D/g, "");

// Caixa de seleção marcada ("on" do HTML) ou valor explícito de um interruptor.
function marcado(valor) {
  return ["on", "true", "1", "sim"].includes(String(valor ?? "").toLowerCase());
}

function revalidar() {
  revalidatePath("/receita-saude");
  revalidatePath("/configuracoes/receita-saude");
}

// Corpo de toda ação: nunca lança e sempre revalida as duas telas do recurso (a ação pode ter
// escrito algo mesmo quando termina em erro).
async function executar(nome, corpo) {
  try {
    return await corpo();
  } catch (erro) {
    console.error(`[receita-saude/acao] ${nome}: ${erro?.message ?? erro}`);
    return { error: "Não foi possível concluir a operação agora. Tente de novo em instantes." };
  } finally {
    revalidar();
  }
}

// O porteiro de todas as ações. Devolve { erro } ou o contexto. `exigirLiberacao: false` pula o
// plano e a liberação e fica só para sair do recurso (voltar à exportação, desativar o emissor):
// um plano rebaixado ou uma liberação retirada não podem prender o profissional num recurso que
// ele não consegue mais desligar.
async function obterContexto({ exigirLiberacao = true } = {}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { erro: "Não autorizado." };

  const { data: usuario, error: erroUsuario } = await supabase
    .from("Usuarios")
    .select("id_user, nome, cpf, crp, plano, role")
    .eq("id_user", user.id)
    .maybeSingle();
  if (erroUsuario || !usuario) return { erro: "Cadastro do profissional não encontrado." };

  const admin = createAdminClient();
  const { data: emissor, error: erroEmissor } = await admin.from(EMISSORES).select("*").eq("owner", user.id).maybeSingle();
  if (erroEmissor) {
    console.error(`[receita-saude/acao] leitura do emissor de ${user.id}: ${erroEmissor.message}`);
    return { erro: "Não foi possível ler o seu emissor agora. Tente de novo." };
  }

  if (exigirLiberacao) {
    if (!PLANOS[usuario.plano]?.temCarneLeao) {
      return { erro: "O Receita Saúde automático está disponível apenas nos planos com Carnê-Leão." };
    }
    if (emissor?.liberado !== true) {
      return { erro: "Este recurso ainda não foi liberado para a sua conta. Solicite a liberação ao suporte da PsiAgente." };
    }
  }
  return { supabase, admin, user, usuario, emissor };
}

// Lê o recibo SÓ se for do usuário da sessão (filtro por dono + conferência).
async function lerReciboDoDono(ctx, reciboId) {
  const id = Number(reciboId);
  if (!Number.isSafeInteger(id) || id <= 0) return { erro: "Recibo inválido." };
  const { data, error } = await ctx.admin
    .from(RECIBOS)
    .select(COLUNAS_RECIBO)
    .eq("id", id)
    .eq("owner", ctx.user.id)
    .maybeSingle();
  if (error) {
    console.error(`[receita-saude/acao] leitura do recibo ${id}: ${error.message}`);
    return { erro: "Não foi possível ler o recibo agora. Tente de novo." };
  }
  if (!data || data.owner !== ctx.user.id) return { erro: "Recibo não encontrado." };
  return { recibo: data };
}

// Cliente da Rebots e ambiente (sandbox | producao) a partir das variáveis de ambiente. A mensagem
// do erro de configuração só cita nomes de variáveis, nunca valores.
function montarRebots(admin) {
  try {
    return { ambiente: ambienteDaApi(process.env.REBOTS_API_URL), cliente: criarClienteDoAmbiente({ supabase: admin }) };
  } catch (erro) {
    console.error(`[receita-saude/acao] Rebots sem configuração: ${erro?.message ?? erro}`);
    return { erro: "A integração com a Rebots não está configurada neste ambiente. Avise o suporte da PsiAgente." };
  }
}

// O recibo que a ação coloca em fila só sai se o emissor estiver em modo Rebots, ativo neste
// ambiente e sem bloqueio (mesmo critério de enviarRecibo e de processarProfissional). Sem isto
// ele ficaria parado, em silêncio. Devolve o texto do problema, ou null se está tudo certo.
function problemaDoEmissor(emissor, ambiente) {
  if (emissor?.modo !== "rebots") return "Escolha o modo Emissão automática (Rebots) para emitir recibos.";
  if (emissor.bloqueio_codigo) {
    const motivo = emissor.bloqueio_mensagem ? ` ${emissor.bloqueio_mensagem}` : "";
    return `O seu emissor está bloqueado.${motivo} Corrija e reative o emissor em Configurações > Receita Saúde.`;
  }
  if (!emissorAtivoNoAmbiente(emissor, ambiente)) {
    return "O seu emissor ainda não está ativo neste ambiente. Ative-o em Configurações > Receita Saúde.";
  }
  return null;
}

// Grava no emissor do dono (sempre com updated_at: a coluna não tem gatilho). true se gravou.
async function gravarEmissor(admin, owner, campos) {
  const { data, error } = await admin
    .from(EMISSORES)
    .update({ ...campos, updated_at: agora() })
    .eq("owner", owner)
    .select("owner");
  if (error || !data?.length) {
    console.error(`[receita-saude/acao] gravação do emissor de ${owner}: ${error?.message ?? "nenhuma linha alterada"}`);
    return false;
  }
  return true;
}

// Tenta enviar já o recibo recém-colocado em fila. Qualquer resultado diferente de "enviado"
// deixa o recibo na fila ou em erro visível, e a varredura horária repete o que for repetível.
async function tentarEnviar(admin, cliente, reciboId) {
  try {
    return await enviarRecibo(admin, cliente, reciboId);
  } catch (erro) {
    console.error(`[receita-saude/acao] envio imediato do recibo ${reciboId}: ${erro?.message ?? erro}`);
    return "adiado";
  }
}

function textoDoEnvio(resultado) {
  if (resultado === "enviado") return "Recibo enviado à Receita; o resultado chega em instantes e aparece na lista.";
  if (resultado === "erro") return "A Rebots recusou o envio do recibo; veja o motivo na lista.";
  return "Recibo na fila; será enviado na próxima varredura (a cada hora).";
}

// ------------------------------------------------------------------ configuração

// Escolhe o modo. Para "rebots" exige plano e liberação; voltar a "exportacao" é sempre permitido.
export async function alterarModo(_prevState, formData) {
  return executar("alterarModo", async () => {
    const modo = String(formData?.get("modo") ?? "");
    if (modo !== "exportacao" && modo !== "rebots") return { error: "Modo inválido." };

    const ctx = await obterContexto({ exigirLiberacao: modo === "rebots" });
    if (ctx.erro) return { error: ctx.erro };

    // Sem linha de emissor o modo já é o padrão (exportação); para "rebots" a linha existe, porque
    // a liberação a criou.
    if (!ctx.emissor || ctx.emissor.modo === modo) {
      return { mensagem: modo === "rebots" ? "Emissão automática já escolhida." : "Exportação em arquivo escolhida." };
    }
    if (!(await gravarEmissor(ctx.admin, ctx.user.id, { modo }))) {
      return { error: "Não foi possível salvar o modo. Tente de novo." };
    }
    return { mensagem: modo === "rebots" ? "Emissão automática escolhida." : "Exportação em arquivo escolhida." };
  });
}

// Declarações do profissional (procuração no e-CAC e verificação em duas etapas). Só GRAVA quando
// a caixa vem marcada e mantém a data da primeira declaração; desmarcar não apaga: a caixa não
// diferencia "desmarcou" de "formulário sem esse campo". Se a declaração deixar de valer, a
// Receita devolve o erro (31 ou 39) e o bloqueio do emissor aparece na tela.
export async function registrarDeclaracoes(_prevState, formData) {
  return executar("registrarDeclaracoes", async () => {
    const ctx = await obterContexto();
    if (ctx.erro) return { error: ctx.erro };
    const { emissor } = ctx;

    const marcadas = { procuracao: marcado(formData?.get("procuracao")), duas_etapas: marcado(formData?.get("duas_etapas")) };
    if (!marcadas.procuracao && !marcadas.duas_etapas) return { error: "Marque as declarações que você cumpriu." };

    const campos = {};
    const dataDeAgora = agora();
    if (marcadas.procuracao && !emissor.procuracao_declarada_em) campos.procuracao_declarada_em = dataDeAgora;
    if (marcadas.duas_etapas && !emissor.duas_etapas_conferida_em) campos.duas_etapas_conferida_em = dataDeAgora;
    if (Object.keys(campos).length === 0) return { mensagem: "Estas declarações já estavam registradas." };

    if (!(await gravarEmissor(ctx.admin, ctx.user.id, campos))) {
      return { error: "Não foi possível registrar as declarações. Tente de novo." };
    }
    return { mensagem: "Declarações registradas." };
  });
}

// Aceite do termo de autorização, na versão atual (TERMO_VERSAO). Exige a caixa `aceito` marcada.
export async function aceitarTermo(_prevState, formData) {
  return executar("aceitarTermo", async () => {
    const ctx = await obterContexto();
    if (ctx.erro) return { error: ctx.erro };
    const { emissor } = ctx;

    if (!marcado(formData?.get("aceito"))) return { error: "Marque a caixa para aceitar o termo." };
    // Se a tela informou a versão que mostrou e ela já foi substituída, o aceite não vale.
    const versaoVista = formData?.get("versao");
    if (versaoVista != null && String(versaoVista) !== TERMO_VERSAO) {
      return { error: "O termo foi atualizado. Recarregue a página, leia a nova versão e aceite de novo." };
    }
    if (emissor.aceite_em && emissor.aceite_versao === TERMO_VERSAO) return { mensagem: "O termo já foi aceito." };

    if (!(await gravarEmissor(ctx.admin, ctx.user.id, { aceite_em: agora(), aceite_versao: TERMO_VERSAO }))) {
      return { error: "Não foi possível registrar o aceite. Tente de novo." };
    }
    return { mensagem: "Termo aceito." };
  });
}

// Chave "emitir automaticamente". Desligada, nada deixa de ser enviado: só a CRIAÇÃO automática
// de recibos para (os que já estão na fila seguem, e "Emitir todos" continua disponível).
export async function alterarEmissaoAutomatica(_prevState, formData) {
  return executar("alterarEmissaoAutomatica", async () => {
    const ctx = await obterContexto();
    if (ctx.erro) return { error: ctx.erro };

    const ligada = marcado(formData?.get("emissao_automatica"));
    if (!(await gravarEmissor(ctx.admin, ctx.user.id, { emissao_automatica: ligada }))) {
      return { error: "Não foi possível salvar a chave. Tente de novo." };
    }
    return { mensagem: ligada ? "Emissão automática ligada." : "Emissão automática desligada." };
  });
}

// ------------------------------------------------------------------ emissor

// Ativa o emissor na Rebots. O checklist é refeito AQUI (nunca se confia no navegador). Trocar o
// CPF depois de ativado exige emissor novo (issuer_versao + 1 e novo issuer_code); o antigo é
// desativado na Rebots. Só grava no banco depois de a Rebots aceitar, tudo num único UPDATE.
export async function ativarEmissorAcao(_prevState, _formData) {
  return executar("ativarEmissor", async () => {
    const ctx = await obterContexto();
    if (ctx.erro) return { error: ctx.erro };
    const { admin, user, usuario, emissor } = ctx;

    const rebots = montarRebots(admin);
    if (rebots.erro) return { error: rebots.erro };
    const { cliente, ambiente } = rebots;

    // Ativar com o modo em exportação deixaria o emissor ativo sem nada emitindo, e o marco
    // `ativado_em` valendo para quando o modo mudasse.
    if (emissor.modo !== "rebots") return { error: "Escolha o modo Emissão automática (Rebots) antes de ativar o emissor." };

    const checklist = checklistDoEmissor({ emissor, usuario: { cpf: usuario.cpf, crp: usuario.crp }, ambienteApi: ambiente });
    if (!checklist.completo) {
      const faltando = checklist.itens.filter((i) => !i.ok).map((i) => i.rotulo);
      return { error: `Ainda falta cumprir: ${faltando.join("; ")}.` };
    }

    const cpf = soDigitos(usuario.cpf);
    const novoIssuer = precisaNovoIssuer(emissor, cpf);
    const versaoAtual = Number.isSafeInteger(emissor.issuer_versao) && emissor.issuer_versao >= 1 ? emissor.issuer_versao : 1;
    const versao = novoIssuer ? versaoAtual + 1 : versaoAtual;
    const issuerCode = novoIssuer || !emissor.issuer_code ? gerarIssuerCode(user.id, versao) : emissor.issuer_code;

    if (novoIssuer) {
      // O callback acha o recibo pelo issuer_code ATUAL do emissor: trocar o código com recibo
      // esperando resposta faria o callback ser ignorado e o recibo ficar parado.
      const { count, error } = await admin
        .from(RECIBOS)
        .select("id", { count: "exact", head: true })
        .eq("owner", user.id)
        .in("status", ["processando", "cancelando"]);
      if (error) return { error: "Não foi possível conferir os recibos em andamento. Tente de novo." };
      if ((count ?? 0) > 0) {
        return {
          error:
            "Há recibos aguardando a resposta da Receita. Espere terminarem antes de trocar o CPF do emissor.",
        };
      }
    }

    const resposta = await cliente.ativarEmissor({
      issuerCode,
      cpf,
      occupationCode: emissor.occupation_code ?? OCUPACAO_PSICOLOGO,
      registration: checklist.registroNormalizado,
    });
    if (!resposta.ok) {
      console.error(
        `[receita-saude/acao] ativar emissor de ${user.id}: ${resposta.tipo} status ${resposta.status} código ${resposta.codigo ?? "-"}`,
      );
      return { error: mensagemDaFalha(resposta, "ativar") };
    }

    // Emissor antigo (CPF antigo) ainda ligado na Rebots: desativa. Só existe nesse ambiente se
    // foi ativado nele. Falha aqui não desfaz a ativação nova, só fica registrada.
    if (novoIssuer && emissor.issuer_code && emissor.emissor_ativo_em && emissor.emissor_ambiente === ambiente) {
      const antigo = await cliente.desativarEmissor({ issuerCode: emissor.issuer_code });
      if (!antigo.ok) {
        console.error(
          `[receita-saude/acao] emissor antigo ${emissor.issuer_code} não desativado: ${antigo.tipo} status ${antigo.status} código ${antigo.codigo ?? "-"}`,
        );
      }
    }

    const dataDeAgora = agora();
    const gravou = await gravarEmissor(admin, user.id, {
      issuer_code: issuerCode,
      issuer_versao: versao,
      emissor_ativo_em: dataDeAgora,
      emissor_ambiente: ambiente,
      cpf_emissor: cpf,
      registro_emissor: checklist.registroNormalizado,
      // Marco: só entram recibos de recebimentos a partir daqui. Fica o da primeira ativação e é
      // renovado em QUALQUER troca de ambiente (sandbox -> produção e produção -> sandbox), para o
      // que foi pago antes da troca não virar recibo retroativo no ambiente novo.
      ativado_em: !emissor.ativado_em || emissor.emissor_ambiente !== ambiente ? dataDeAgora : emissor.ativado_em,
      bloqueio_codigo: null,
      bloqueio_mensagem: null,
      bloqueio_em: null,
    });
    if (!gravou) {
      return {
        error:
          "O emissor foi cadastrado na Rebots, mas não foi possível gravar a ativação aqui. Clique em Ativar de novo; é seguro repetir.",
      };
    }
    return { mensagem: "Emissor ativado. Os pagamentos registrados a partir de agora entram na emissão." };
  });
}

// Desativa o emissor (na Rebots e aqui). Não apaga nada: recibos em fila ficam parados; o CPF, o
// código e o ambiente ficam gravados (trocar de CPF depois ainda pede emissor novo). Sempre
// permitida ao dono, mesmo sem plano ou liberação.
export async function desativarEmissorAcao(_prevState, _formData) {
  return executar("desativarEmissor", async () => {
    const ctx = await obterContexto({ exigirLiberacao: false });
    if (ctx.erro) return { error: ctx.erro };
    const { admin, user, emissor } = ctx;

    if (!emissor?.emissor_ativo_em) return { mensagem: "O emissor já está desativado." };

    const rebots = montarRebots(admin);
    if (rebots.erro) return { error: rebots.erro };
    const { cliente, ambiente } = rebots;

    // Ativado em outro ambiente: aqui na Rebots ele não existe, só falta limpar o cadastro.
    if (emissor.issuer_code && emissor.emissor_ambiente === ambiente) {
      const resposta = await cliente.desativarEmissor({ issuerCode: emissor.issuer_code });
      // "inexistente": a Rebots já não conhece o emissor, então o objetivo está cumprido.
      if (!resposta.ok && resposta.tipo !== "inexistente") {
        console.error(
          `[receita-saude/acao] desativar emissor de ${user.id}: ${resposta.tipo} status ${resposta.status} código ${resposta.codigo ?? "-"}`,
        );
        return { error: mensagemDaFalha(resposta, "desativar") };
      }
    }

    if (!(await gravarEmissor(admin, user.id, { emissor_ativo_em: null }))) {
      return { error: "O emissor foi desativado na Rebots, mas não foi possível gravar aqui. Tente de novo." };
    }
    return { mensagem: "Emissor desativado. Recibos que estavam na fila ficam parados até uma nova ativação." };
  });
}

// ------------------------------------------------------------------ recibos

// "Emitir todos": cria os recibos dos pagamentos elegíveis mesmo com a chave automática desligada
// e envia os da fila. Pendências (CPF inválido etc.) não entram: aparecem em listarPendencias.
export async function emitirAgora() {
  return executar("emitirAgora", async () => {
    const ctx = await obterContexto();
    if (ctx.erro) return { error: ctx.erro };
    const { admin, user, emissor } = ctx;

    const rebots = montarRebots(admin);
    if (rebots.erro) return { error: rebots.erro };
    const { cliente, ambiente } = rebots;

    const problema = problemaDoEmissor(emissor, ambiente);
    if (problema) return { error: problema };

    const { criados, enviados } = await processarProfissional(
      admin,
      user.id,
      {
        cliente,
        ambiente,
        hoje: hojeISO(),
        acessoPermitido: criarAcessoPermitido(admin),
        listarLinhas: (periodo) => listarLinhasParaRecibo(periodo, { supabase: admin, ownerId: user.id }),
      },
      { forcar: true },
    );
    if (criados === 0 && enviados === 0) return { mensagem: "Não há pagamentos novos para emitir." };
    return { mensagem: `${criados} recibo(s) criado(s) e ${enviados} enviado(s) à Receita. O resultado chega em instantes.` };
  });
}

// Pede o cancelamento de um recibo emitido (conta como um processamento).
export async function cancelarReciboAcao(reciboId, motivo) {
  return executar("cancelarRecibo", async () => {
    const texto = String(motivo ?? "").trim();
    if (!texto) return { error: "Informe o motivo do cancelamento." };
    if (texto.length > LIMITE_MOTIVO_CANCELAMENTO) {
      return { error: `O motivo do cancelamento passa de ${LIMITE_MOTIVO_CANCELAMENTO} caracteres.` };
    }

    const ctx = await obterContexto();
    if (ctx.erro) return { error: ctx.erro };
    const lido = await lerReciboDoDono(ctx, reciboId);
    if (lido.erro) return { error: lido.erro };
    const { recibo } = lido;
    if (recibo.status !== "emitido") return { error: "Só é possível cancelar um recibo emitido." };

    const rebots = montarRebots(ctx.admin);
    if (rebots.erro) return { error: rebots.erro };
    // O cliente fala com UM ambiente; cancelar aqui um recibo do outro seria um pedido sem sentido.
    if (recibo.ambiente !== rebots.ambiente) {
      return { error: "Este recibo foi emitido em outro ambiente (teste ou produção) e não pode ser cancelado agora." };
    }

    const resultado = await cancelarRecibo(ctx.admin, rebots.cliente, recibo.id, texto);
    if (!resultado.ok) {
      // Recusa da Rebots (traz `falha`): texto fixo, o motivo dela fica no aviso do recibo na lista.
      // As demais recusas têm texto próprio da PsiAgente, em português.
      if (resultado.falha) {
        console.error(
          `[receita-saude/acao] cancelar recibo ${recibo.id}: ${resultado.falha.tipo} status ${resultado.falha.status} código ${resultado.falha.codigo ?? "-"}`,
        );
        return { error: mensagemDaFalha(resultado.falha, "cancelar") };
      }
      return { error: resultado.mensagem };
    }
    return { mensagem: "Cancelamento solicitado. O resultado chega em instantes e conta como um processamento." };
  });
}

// Reenvia um recibo com erro corrigível (mesmo receipt_id): volta para a fila e já tenta enviar.
// `alertada_em` é zerado pela própria reenviarCorrigido, na mesma gravação que devolve o recibo à
// fila: sem isso, um segundo erro do mesmo recibo nunca seria alertado pela varredura.
export async function reenviarCorrigidoAcao(reciboId) {
  return executar("reenviarCorrigido", async () => {
    const ctx = await obterContexto();
    if (ctx.erro) return { error: ctx.erro };
    const lido = await lerReciboDoDono(ctx, reciboId);
    if (lido.erro) return { error: lido.erro };
    const { recibo } = lido;
    if (recibo.status !== "erro" || recibo.erro_reenviavel !== true) {
      return { error: "Só é possível reenviar um recibo com erro corrigível." };
    }

    const rebots = montarRebots(ctx.admin);
    if (rebots.erro) return { error: rebots.erro };
    const { cliente, ambiente } = rebots;
    if (recibo.ambiente !== ambiente) {
      return { error: "Este recibo é de outro ambiente (teste ou produção) e não pode ser reenviado agora." };
    }
    // Com o emissor bloqueado o recibo voltaria para a fila e ficaria lá, parado. Quem tira o
    // bloqueio é a reativação do emissor, depois de o profissional corrigir o problema.
    const problema = problemaDoEmissor(ctx.emissor, ambiente);
    if (problema) return { error: problema };

    // Recusa com texto próprio: o recibo mudou de estado, ou uma linha dele já está no arquivo do
    // Carnê-Leão (reenviar declararia o pagamento duas vezes).
    const reenvio = await reenviarCorrigido(ctx.admin, recibo.id);
    if (!reenvio.ok) return { error: reenvio.motivo };

    return { mensagem: textoDoEnvio(await tentarEnviar(ctx.admin, cliente, recibo.id)) };
  });
}

// "Emitir de novo": de um recibo cancelado ou com erro definitivo, cria OUTRO recibo (id novo) a
// partir dos dados ATUAIS do cadastro (R13) e já tenta enviar.
export async function emitirDeNovoAcao(reciboId) {
  return executar("emitirDeNovo", async () => {
    const ctx = await obterContexto();
    if (ctx.erro) return { error: ctx.erro };
    const lido = await lerReciboDoDono(ctx, reciboId);
    if (lido.erro) return { error: lido.erro };
    const { recibo } = lido;

    const rebots = montarRebots(ctx.admin);
    if (rebots.erro) return { error: rebots.erro };
    const { cliente, ambiente } = rebots;
    // O recibo novo nasce no ambiente atual: refazer aqui um recibo de teste emitiria um recibo
    // real a partir de um pagamento do período de teste (ou o contrário).
    if (recibo.ambiente !== ambiente) {
      return { error: "Este recibo é de outro ambiente (teste ou produção) e não pode ser emitido de novo agora." };
    }
    const problema = problemaDoEmissor(ctx.emissor, ambiente);
    if (problema) return { error: problema };

    const resultado = await emitirDeNovo(ctx.admin, recibo.id, {
      listarLinhas: (periodo) => listarLinhasParaRecibo(periodo, { supabase: ctx.admin, ownerId: ctx.user.id }),
      hoje: hojeISO(),
      emissor: ctx.emissor,
      ambiente,
    });
    if (!resultado.novoId) return { error: resultado.motivo ?? "Não foi possível emitir este recibo de novo." };

    return { mensagem: textoDoEnvio(await tentarEnviar(ctx.admin, cliente, resultado.novoId)) };
  });
}

// "Reenviar ao pagador": atualiza o contato do pagador pelo cadastro de agora, libera os canais já
// enviados e entrega de novo. Só para recibo emitido em produção. Também zera `tentativas_entrega`
// (a varredura volta a tentar até o limite) e `alertada_em` (uma nova falha esgotada é alertada de
// novo). `ultimo_erro` não é tocado aqui: entregarRecibo só apaga o que é falha de entrega.
export async function reenviarEntregaAcao(reciboId) {
  return executar("reenviarEntrega", async () => {
    const ctx = await obterContexto();
    if (ctx.erro) return { error: ctx.erro };
    const lido = await lerReciboDoDono(ctx, reciboId);
    if (lido.erro) return { error: lido.erro };
    const { recibo } = lido;
    if (recibo.status !== "emitido") return { error: "Só é possível reenviar um recibo emitido." };
    if (recibo.ambiente !== "producao") return { error: "Recibos de teste (sandbox) nunca são enviados ao pagador." };

    // Contato de agora (o recibo guarda o do dia da criação). Só vale se a linha ainda é do mesmo
    // pagador: o recibo fiscal é dele, e outro responsável no cadastro não deve recebê-lo.
    let pagadorEmail = recibo.pagador_email;
    let pagadorTelefone = recibo.pagador_telefone;
    try {
      const dia = String(recibo.data_pagamento ?? "").slice(0, 10);
      const linhas = await listarLinhasParaRecibo({ dataInicio: dia, dataFim: dia }, { supabase: ctx.admin, ownerId: ctx.user.id });
      const atual = linhas.find(
        (l) => Number(l.reciboId) === Number(recibo.id) && soDigitos(l.cpfPagador) === soDigitos(recibo.cpf_pagador),
      );
      if (atual) {
        pagadorEmail = atual.pagadorEmail ?? null;
        pagadorTelefone = atual.pagadorTelefone ?? null;
      }
    } catch (erro) {
      console.error(`[receita-saude/acao] recibo ${recibo.id}: contato não atualizado: ${erro?.message ?? erro}`);
    }

    const { data: preparado, error } = await ctx.admin
      .from(RECIBOS)
      .update({
        pagador_email: pagadorEmail,
        pagador_telefone: pagadorTelefone,
        enviada_email_em: null,
        enviada_whatsapp_em: null,
        copia_profissional_em: null,
        tentativas_entrega: 0,
        alertada_em: null,
        updated_at: agora(),
      })
      .eq("id", recibo.id)
      .eq("owner", ctx.user.id)
      .eq("status", "emitido")
      .eq("ambiente", "producao")
      .select("id");
    if (error || !preparado?.length) {
      return { error: "Não foi possível preparar o reenvio (o recibo mudou de estado). Atualize a página." };
    }

    const resultado = await entregarRecibo(ctx.admin, recibo.id);
    // "adiado" em todos os canais: o banco não deixou ler o recibo, nada foi enviado.
    if (Object.values(resultado).includes("adiado")) {
      return { error: "Não foi possível consultar o recibo agora. Tente de novo em instantes." };
    }
    const nomes = { email: "e-mail ao pagador", whatsapp: "WhatsApp ao pagador", copia: "cópia ao profissional" };
    const lista = (estado) =>
      Object.entries(resultado)
        .filter(([, valor]) => valor === estado)
        .map(([canal]) => nomes[canal]);
    const enviados = lista("enviado");
    const falhas = lista("falhou");

    if (falhas.length > 0) {
      const certos = enviados.length > 0 ? ` Enviado: ${enviados.join(", ")}.` : "";
      return { error: `Não foi possível enviar: ${falhas.join(", ")}.${certos} A PsiAgente tenta de novo em breve.` };
    }
    if (enviados.length === 0) {
      return { error: "Não há para onde enviar: o pagador não tem e-mail no cadastro nem WhatsApp autorizado." };
    }
    return { mensagem: `Enviado: ${enviados.join(", ")}.` };
  });
}
