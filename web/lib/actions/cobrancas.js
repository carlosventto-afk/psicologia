"use server";

import { redirect } from "next/navigation";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { listarResponsaveisDoPaciente } from "@/lib/data/responsaveis-financeiros";
import { buscarCobranca, listarEnviosDaCobranca, listarPacientesComPendencias } from "@/lib/data/cobrancas";
import {
  assuntoDaCobranca,
  bloqueioDoEnvio,
  destinatarioDaCobranca,
  mensagemErroDoProvedor,
  mensagemSemDestinatario,
  montarEmailDaCobranca,
  remetenteDaCobranca,
  validarTextoDoEnvio,
} from "@/lib/cobranca-envio";
import { enviarEmailCobranca } from "@/lib/email/enviar-cobranca";
import {
  textoDeCobranca,
  escolherResponsavel,
  mensagemErroCobranca,
  gruposPorResponsavel,
  pacientePrincipal,
  mesFiltroValido,
  intervaloDoMes,
  planoDeCobrancasDoMes,
  documentoDaCobranca,
  hojeSaoPaulo,
} from "@/lib/cobranca";
import { emitirEEntregarCobranca } from "@/lib/nfse-emitir-entregar";
import { resolverEmissaoPor } from "@/lib/nota-fiscal";
import { dispararAposRecebimento } from "@/lib/receita-saude/gatilho";

const TIPOS = ["nenhum", "recibo", "nota_fiscal"];

function revalidarTudo(pacienteId) {
  revalidatePath("/cobrancas");
  revalidatePath("/agenda");
  revalidatePath("/financeiro");
  if (pacienteId) revalidatePath(`/pacientes/${pacienteId}`);
}

// Cria a cobranca de um paciente. Devolve { id } ou { error }; so ids, tipo,
// periodo e responsavel vao ao banco (o SQL recalcula o saldo).
async function criarUma(supabase, { pacienteId, sessaoIds, tipoDocumento, periodo, responsavelEscolhido, emissaoPor }) {
  if (!pacienteId) return { error: "Paciente não informado." };
  if (!TIPOS.includes(tipoDocumento)) return { error: "Tipo de documento inválido." };
  if (sessaoIds.length === 0) return { error: "Selecione ao menos uma sessão." };

  // So nota_fiscal usa emissao_por; vazio deixa o SQL derivar da flag do paciente.
  const emissao = resolverEmissaoPor(tipoDocumento, emissaoPor);
  if (emissao.error) return { error: emissao.error };

  let responsaveis;
  try {
    responsaveis = await listarResponsaveisDoPaciente(pacienteId);
  } catch {
    return { error: "Não foi possível carregar os responsáveis financeiros." };
  }
  const resp = escolherResponsavel(responsaveis, responsavelEscolhido);
  if (resp.error) return { error: resp.error };

  const { data, error } = await supabase.rpc("criar_cobranca", {
    p_paciente: pacienteId,
    p_sessoes: sessaoIds,
    p_tipo_documento: tipoDocumento,
    p_periodo: periodo || null,
    p_responsavel: resp.id,
    p_emissao_por: emissao.valor,
  });
  if (error) return { error: mensagemErroCobranca(error) };
  return { id: Number(data) };
}

// Guarda como principal a escolha feita para os pacientes marcados com
// salvar_<pacienteId>. Falha aqui nao desfaz a cobranca: vira aviso.
async function guardarPrincipais(supabase, formData, itens) {
  const avisos = [];
  for (const { pacienteId, nome, responsavelId } of itens) {
    if (formData.get(`salvar_${pacienteId}`) !== "sim") continue;
    const { error } = await supabase.rpc("definir_responsavel_principal", {
      p_paciente: pacienteId,
      p_responsavel: responsavelId,
    });
    if (error) avisos.push(`${nome}: não foi possível guardar o responsável principal.`);
  }
  return avisos;
}

export async function criarCobranca(prevState, formData) {
  const supabase = await createClient();
  const pacienteId = Number(formData.get("paciente"));
  const sessaoIds = formData.getAll("sessao_id").map(Number).filter(Boolean);
  const escolhido = formData.get("responsavel_financeiro");

  const r = await criarUma(supabase, {
    pacienteId,
    sessaoIds,
    tipoDocumento: formData.get("tipo_documento"),
    periodo: formData.get("periodo"),
    responsavelEscolhido: escolhido ? Number(escolhido) : null,
    emissaoPor: formData.get("emissao_por"),
  });
  if (r.error) return { error: r.error };

  revalidarTudo(pacienteId);
  redirect(`/cobrancas/${r.id}`);
}

// Campos: paciente_id (repetido, um por paciente marcado); por paciente:
// tipo_documento_<id>, sessao_id_<id> (repetido), responsavel_financeiro_<id>
// (so quando ha mais de um responsavel), emissao_por_<id> (so nota_fiscal); periodo (primeiro dia do mes).
// juntar_<responsavelId> = "sim": os pacientes marcados que dividem esse responsavel
// entram numa so cobranca (um recebimento e uma nota), com tipo_grupo_<responsavelId>
// e emissao_grupo_<responsavelId>. O paciente principal e quem paga, se tem sessao
// nela; senao, o da sessao mais antiga. salvar_<id>: guarda o responsavel escolhido.
export async function criarCobrancasDoMes(prevState, formData) {
  const supabase = await createClient();
  const periodo = formData.get("periodo");
  const pacienteIds = [...new Set(formData.getAll("paciente_id").map(Number).filter(Boolean))];

  if (pacienteIds.length === 0) return { error: "Marque ao menos um paciente." };

  const nomes = new Map();
  const { data: pacientes } = await supabase.from("Paciente").select("id, nome").in("id", pacienteIds);
  for (const p of pacientes ?? []) nomes.set(Number(p.id), p.nome);
  const nomeDe = (id) => nomes.get(id) ?? `Paciente ${id}`;

  const porPaciente = new Map(
    pacienteIds.map((pacienteId) => {
      const escolhido = formData.get(`responsavel_financeiro_${pacienteId}`);
      return [
        pacienteId,
        {
          pacienteId,
          sessaoIds: formData.getAll(`sessao_id_${pacienteId}`).map(Number).filter(Boolean),
          tipoDocumento: formData.get(`tipo_documento_${pacienteId}`),
          periodo,
          responsavelEscolhido: escolhido ? Number(escolhido) : null,
          emissaoPor: formData.get(`emissao_por_${pacienteId}`),
        },
      ];
    }),
  );

  // Responsavel efetivo de cada paciente (so para detectar quem pode ser juntado;
  // quem falhar aqui segue o caminho individual, que reporta o erro).
  const itens = [];
  const pagadores = new Map();
  for (const entrada of porPaciente.values()) {
    try {
      const lista = await listarResponsaveisDoPaciente(entrada.pacienteId);
      const resp = escolherResponsavel(lista, entrada.responsavelEscolhido);
      if (resp.error) continue;
      itens.push({ pacienteId: entrada.pacienteId, nome: nomeDe(entrada.pacienteId), responsavelId: resp.id });
      pagadores.set(resp.id, lista.find((r) => r.id === resp.id));
    } catch {
      // segue individual
    }
  }
  const grupos = gruposPorResponsavel(itens).filter(
    (g) => formData.get(`juntar_${g.responsavelId}`) === "sim",
  );
  const emGrupo = new Set(grupos.flatMap((g) => g.pacienteIds));

  let criadas = 0;
  const falhas = [];
  const comFalha = new Set();
  const registrar = (r, pacienteId, nome) => {
    if (r.error) falhas.push({ pacienteId, nome, error: r.error });
    else criadas += 1;
  };

  // Cada cobranca em sua propria transacao: uma falha nao aborta as outras.
  for (const g of grupos) {
    const sessaoIds = [...new Set(g.pacienteIds.flatMap((id) => porPaciente.get(id).sessaoIds))];
    const { data: sessoes } = await supabase.from("Sessao").select("id, data, horario, paciente").in("id", sessaoIds);
    const pagador = pagadores.get(g.responsavelId);
    const principalId = pacientePrincipal(sessoes ?? [], pagador?.paciente_vinculado) ?? g.pacienteIds[0];
    const doPrincipal = porPaciente.get(principalId);
    const padrao = documentoDaCobranca(pagador, doPrincipal);
    const r = await criarUma(supabase, {
      ...doPrincipal,
      tipoDocumento: formData.get(`tipo_grupo_${g.responsavelId}`) ?? padrao.tipoDocumento,
      emissaoPor: formData.get(`emissao_grupo_${g.responsavelId}`) ?? padrao.emissaoPor,
      sessaoIds,
      responsavelEscolhido: g.responsavelId,
    });
    if (r.error) g.pacienteIds.forEach((id) => comFalha.add(id));
    registrar(r, principalId, g.pacienteIds.map(nomeDe).join(" + "));
  }

  for (const entrada of porPaciente.values()) {
    if (emGrupo.has(entrada.pacienteId)) continue;
    const r = await criarUma(supabase, entrada);
    if (r.error) comFalha.add(entrada.pacienteId);
    registrar(r, entrada.pacienteId, nomeDe(entrada.pacienteId));
  }

  const avisos = await guardarPrincipais(supabase, formData, itens.filter((i) => !comFalha.has(i.pacienteId)));

  revalidatePath("/cobrancas/nova");
  revalidatePath("/cobrancas");
  revalidatePath("/agenda");
  revalidatePath("/financeiro");
  for (const id of pacienteIds) revalidatePath(`/pacientes/${id}`);

  return { criadas, falhas, avisos, juntadas: grupos.length };
}

// Um clique: tudo o que esta pendente na competencia, pela regra de
// planoDeCobrancasDoMes. O formulario manda o mes e as escolhas de quem paga
// (responsavel_<pacienteId>, salvar_<pacienteId>) e do que separar
// (separar_<responsavelId>); o que cobrar e recalculado aqui.
export async function gerarCobrancasDaCompetencia(prevState, formData) {
  const mes = mesFiltroValido(formData.get("mes"));
  if (!mes) return { error: "Competência inválida." };
  const [ano, numero] = mes.split("-").map(Number);
  const { inicio, fim } = intervaloDoMes(ano, numero);

  let plano;
  try {
    const pendencias = await listarPacientesComPendencias({ inicio, fim });
    const escolhas = Object.fromEntries(
      pendencias.map((g) => [g.paciente.id, formData.get(`responsavel_${g.paciente.id}`)]),
    );
    const separados = pendencias
      .flatMap((g) => g.responsaveis.map((r) => r.id))
      .filter((id) => formData.get(`separar_${id}`) === "sim");
    plano = planoDeCobrancasDoMes(pendencias, hojeSaoPaulo(), { escolhas, separados });
  } catch {
    return { error: "Não foi possível carregar as sessões pendentes." };
  }

  const supabase = await createClient();
  const ids = [];
  const falhas = [];
  // Cada cobranca em sua propria transacao: uma falha nao aborta as outras.
  const cobrados = [];
  for (const c of plano.cobrancas) {
    const r = await criarUma(supabase, {
      pacienteId: c.principalId,
      sessaoIds: c.sessaoIds,
      tipoDocumento: c.tipoDocumento,
      periodo: inicio,
      responsavelEscolhido: c.responsavelId,
      emissaoPor: c.emissaoPor,
    });
    if (r.error) {
      falhas.push({ pacienteId: c.principalId, nome: c.pacientes.map((p) => p.nome).join(" + "), error: r.error });
      continue;
    }
    ids.push(r.id);
    cobrados.push(...c.pacientes.map((p) => ({ pacienteId: p.id, nome: p.nome, responsavelId: c.responsavelId })));
  }
  const avisos = await guardarPrincipais(supabase, formData, cobrados);

  revalidatePath("/cobrancas/nova");
  revalidatePath("/cobrancas");
  revalidatePath("/agenda");
  revalidatePath("/financeiro");
  for (const p of plano.cobrancas.flatMap((c) => c.pacientes)) revalidatePath(`/pacientes/${p.id}`);

  return { criadas: ids.length, ids, falhas, avisos };
}

// Desfaz o lote que acabou de ser gerado: cancela so as cobrancas informadas. A
// funcao do banco confere o dono e recusa a que nao estiver mais aberta.
export async function desfazerCobrancasGeradas(prevState, formData) {
  const ids = [...new Set(formData.getAll("cobranca_id").map(Number).filter(Boolean))];
  if (ids.length === 0) return { error: "Não há cobranças para desfazer." };

  const supabase = await createClient();
  const { data: cobrancas } = await supabase.from("Cobranca").select("paciente").in("id", ids);

  let desfeitas = 0;
  const falhas = [];
  for (const id of ids) {
    const { error } = await supabase.rpc("cancelar_cobranca", { p_cobranca: id });
    if (error) falhas.push({ id, error: mensagemErroCobranca(error) });
    else desfeitas += 1;
  }

  revalidatePath("/cobrancas/nova");
  revalidatePath("/cobrancas");
  revalidatePath("/agenda");
  revalidatePath("/financeiro");
  for (const c of cobrancas ?? []) revalidatePath(`/pacientes/${c.paciente}`);

  // `lote` diz a tela a qual geracao este resultado pertence.
  return { lote: ids.join(","), desfeitas, falhas };
}

// Emissão automática depois do recebimento. Nunca altera o resultado do recebimento:
// qualquer falha vira só log (a cobrança mostra o estado da nota e o botão manual).
// Roda em after(): não bloqueia a resposta do recebimento (a SEFIN pode levar ~60 s).
async function emitirNotaAposRecebimento(supabase, cobrancaId, cob) {
  try {
    if (cob?.tipo_documento !== "nota_fiscal") return;

    const { data: fiscal } = await supabase
      .from("DadosFiscaisProfissional")
      .select("emissao_automatica")
      .eq("owner", cob.owner)
      .maybeSingle();
    if (fiscal?.emissao_automatica !== true) return;

    await emitirEEntregarCobranca(supabase, cobrancaId);
    // Atualiza as telas para mostrar a nota depois de pronta.
    revalidatePath(`/cobrancas/${cobrancaId}`);
    revalidatePath("/notas-fiscais");
  } catch (e) {
    console.error(`NFS-e: falha no gatilho de recebimento (cobranca ${cobrancaId}): ${e?.message ?? e}`);
  }
}

export async function receberCobranca(cobrancaId, prevState, formData) {
  const supabase = await createClient();

  const { data: cob } = await supabase.from("Cobranca").select("paciente, tipo_documento, owner").eq("id", cobrancaId).maybeSingle();

  const { error } = await supabase.rpc("receber_cobranca", {
    p_cobranca: cobrancaId,
    p_data: formData.get("data_recebimento") || null,
    p_conta: Number(formData.get("conta")) || null,
    p_forma: formData.get("forma_pagamento") || null,
  });
  if (error) return { error: mensagemErroCobranca(error) };

  after(() => emitirNotaAposRecebimento(supabase, cobrancaId, cob));

  // Receita Saúde automático: o dono é o usuário da sessão. Falha ao ler a sessão só vira log e
  // nunca muda o resultado do recebimento.
  try {
    const { data: sessao } = await supabase.auth.getUser();
    const owner = sessao?.user?.id;
    if (owner) after(() => dispararAposRecebimento(owner));
  } catch (erro) {
    console.error(`[receita-saude] gatilho não agendado: ${erro?.message ?? erro}`);
  }

  revalidarTudo(cob ? Number(cob.paciente) : null);
  revalidatePath(`/cobrancas/${cobrancaId}`);
  revalidatePath("/notas-fiscais");
  redirect(`/cobrancas/${cobrancaId}`);
}

// Envia a mensagem de cobranca por e-mail ao pagador e registra a tentativa. Sem
// `texto`, usa o texto padrao da cobranca; com ele (tela da cobranca), o que o
// usuario ajustou. O destinatario vem sempre do cadastro, nunca do navegador.
// `atualizar: false` e do envio em lote, que atualiza a tela uma vez no fim.
export async function enviarCobrancaPorEmail(cobrancaId, texto, { atualizar = true } = {}) {
  const id = Number(cobrancaId);
  if (!Number.isInteger(id) || id <= 0) return { error: "Cobrança inválida." };

  const supabase = await createClient();
  const { data: sessao } = await supabase.auth.getUser();
  const usuarioId = sessao?.user?.id ?? null;

  let cobranca;
  let envios = [];
  try {
    cobranca = await buscarCobranca(id);
    if (cobranca) envios = await listarEnviosDaCobranca(id);
  } catch {
    return { error: "Não foi possível carregar a cobrança." };
  }
  if (!cobranca) return { error: "Cobrança não encontrada." };

  const bloqueio = bloqueioDoEnvio({ cobranca, usuarioId, envios, agora: new Date() });
  if (bloqueio) return { error: bloqueio };

  const destino = destinatarioDaCobranca(cobranca);
  if (!destino.email) return { error: mensagemSemDestinatario(destino.motivo) };

  let mensagem;
  if (texto == null) {
    mensagem = textoDeCobranca(cobranca, { chavePix: cobranca.chavePix });
  } else {
    const validado = validarTextoDoEnvio(texto);
    if (!validado.ok) return { error: validado.erro };
    mensagem = validado.texto;
  }

  const nomeProfissional = cobranca.profissional?.nome ?? "";
  const resultado = await enviarEmailCobranca({
    from: remetenteDaCobranca(nomeProfissional),
    to: destino.email,
    replyTo: cobranca.profissional?.emailResposta ?? null,
    subject: assuntoDaCobranca(nomeProfissional),
    ...montarEmailDaCobranca({ texto: mensagem, nomeProfissional }),
  });

  // O e-mail ja saiu (ou falhou): falha ao registrar nao muda a resposta, so vai ao log.
  const { error: erroRegistro } = await supabase.from("CobrancaEnvio").insert({
    cobranca: id,
    destinatario: destino.email,
    situacao: resultado.ok ? "enviado" : "falhou",
    erro: resultado.ok ? null : String(resultado.erro ?? "").slice(0, 500),
  });
  if (erroRegistro) console.error(`Cobranca ${id}: o envio foi tentado mas o registro falhou: ${erroRegistro.message}`);

  if (atualizar) {
    revalidatePath(`/cobrancas/${id}`);
    revalidatePath("/cobrancas/enviar");
  }
  return resultado.ok ? { ok: true, para: destino.email } : { error: mensagemErroDoProvedor(resultado) };
}

export async function alterarTipoDocumento(cobrancaId, tipoDocumento) {
  if (!TIPOS.includes(tipoDocumento)) return { error: "Tipo de documento inválido." };

  const supabase = await createClient();
  const emissao = resolverEmissaoPor(tipoDocumento, "cobranca");

  const { error } = await supabase
    .from("Cobranca")
    .update({ tipo_documento: tipoDocumento, emissao_por: emissao.valor })
    .eq("id", cobrancaId);
  if (error) return { error: mensagemErroCobranca(error) };

  revalidatePath(`/cobrancas/${cobrancaId}`);
  revalidatePath("/cobrancas");
  revalidatePath("/notas-fiscais");
  return { ok: true };
}

export async function editarRecebimento(cobrancaId, { data, conta, forma }) {
  if (!data) return { error: "Informe a data do recebimento." };
  if (!conta) return { error: "Selecione uma conta." };
  if (!["Dinheiro", "Pix", "Cartão"].includes(forma)) return { error: "Forma de pagamento inválida." };

  const supabase = await createClient();

  const { data: cob } = await supabase
    .from("Cobranca")
    .select("recebimento, paciente")
    .eq("id", cobrancaId)
    .maybeSingle();
  if (!cob?.recebimento) return { error: "Cobrança sem recebimento." };

  const { data: rec } = await supabase
    .from("Recebimento")
    .select("lancamento")
    .eq("id", cob.recebimento)
    .maybeSingle();

  const { error: erroRec } = await supabase
    .from("Recebimento")
    .update({ data_recebimento: data, conta: Number(conta), forma_pagamento: forma })
    .eq("id", cob.recebimento);
  if (erroRec) return { error: erroRec.message };

  if (rec?.lancamento) {
    await supabase
      .from("LancamentoFinanceiro")
      .update({ data, conta: Number(conta) })
      .eq("id", rec.lancamento);
  }

  revalidarTudo(cob.paciente ? Number(cob.paciente) : null);
  revalidatePath(`/cobrancas/${cobrancaId}`);
  return { ok: true };
}

export async function cancelarCobranca(cobrancaId) {
  const supabase = await createClient();

  const { data: cob } = await supabase.from("Cobranca").select("paciente").eq("id", cobrancaId).maybeSingle();

  const { error } = await supabase.rpc("cancelar_cobranca", { p_cobranca: cobrancaId });
  if (error) return { error: mensagemErroCobranca(error) };

  revalidarTudo(cob ? Number(cob.paciente) : null);
  revalidatePath(`/cobrancas/${cobrancaId}`);
  return { ok: true };
}
