"use server";

import { redirect } from "next/navigation";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { gerarSessoesAteHorizonte, horizonteAtual } from "@/lib/recorrencia";
import { deslocarDataDaSerie } from "@/lib/recorrencia-datas";
import { ajusteDaSerie, podeArrastar, validarRemarcacao } from "@/lib/agenda-arraste";
import { criarRecebimento } from "@/lib/recebimento";
import { mensagemBloqueioOu } from "@/lib/cobranca";
import { cancelarRecorrencia } from "@/lib/actions/recorrencias";
import { dispararAposRecebimento } from "@/lib/receita-saude/gatilho";

export async function criarSessao(prevState, formData) {
  const supabase = await createClient();

  const paciente = Number(formData.get("paciente"));
  const data = formData.get("data");
  const horario = formData.get("horario");
  const duracao_min = Number(formData.get("duracao_min"));
  const tipoSessao = formData.get("tipo_sessao");
  const valor = Number(formData.get("valor"));

  const { error: erroPaciente } = await supabase
    .from("Paciente")
    .select("id")
    .eq("id", paciente)
    .single();

  if (erroPaciente) {
    return { error: "Paciente não encontrado." };
  }

  let recorrenciaCriada = null;

  // Semanal/Quinzenal/Mensal: cria a série (Recorrencia) antes da sessão,
  // pra já linkar recorrencia_id na sessão inicial. Avulso não cria série.
  if (tipoSessao !== "Avulso") {
    const { data: recorrencia, error: erroRecorrencia } = await supabase
      .from("Recorrencia")
      .insert({
        paciente,
        frequencia: tipoSessao,
        horario,
        duracao_min,
        tipo_sessao: tipoSessao,
        data_inicio: data,
        gerado_ate: data,
      })
      .select("id, paciente, frequencia, horario, duracao_min, tipo_sessao, data_inicio, gerado_ate")
      .single();

    if (erroRecorrencia) {
      return { error: "Não foi possível criar a recorrência." };
    }
    recorrenciaCriada = recorrencia;
  }

  const { error } = await supabase.from("Sessao").insert({
    paciente,
    data,
    horario,
    duracao_min,
    tipo_sessao: tipoSessao,
    valor,
    status: "Marcada",
    Realizado: false,
    recorrencia_id: recorrenciaCriada?.id ?? null,
  });

  if (error) {
    return { error: "Não foi possível salvar a sessão." };
  }

  // Estende a série até o horizonte de 3 meses (gera as próximas ocorrências
  // além da sessão inicial que acabou de ser criada).
  if (recorrenciaCriada) {
    await gerarSessoesAteHorizonte(recorrenciaCriada, horizonteAtual());
  }

  revalidatePath("/agenda");
  revalidatePath("/painel");
  revalidatePath("/recorrencias");
  redirect(formData.get("voltar_para") || "/agenda");
}

export async function atualizarSessao(sessaoId, prevState, formData) {
  const supabase = await createClient();

  const { data: sessaoAntes, error: erroSessaoAntes } = await supabase
    .from("Sessao")
    .select("data, horario, paciente, recorrencia_id, Realizado")
    .eq("id", sessaoId)
    .single();

  if (erroSessaoAntes) {
    return { error: "Não foi possível carregar a sessão." };
  }

  if (sessaoAntes.Realizado) {
    return { error: "Esta sessão já foi registrada como realizada e não pode ser editada." };
  }

  const novaData = formData.get("data");
  const novoHorario = formData.get("horario");
  const aplicarSerie = formData.get("aplicar_serie") === "true";

  const { error } = await supabase
    .from("Sessao")
    .update({
      paciente: Number(formData.get("paciente")),
      data: novaData,
      horario: novoHorario,
      duracao_min: Number(formData.get("duracao_min")),
      tipo_sessao: formData.get("tipo_sessao"),
      valor: Number(formData.get("valor")),
    })
    .eq("id", sessaoId);

  if (error) {
    return { error: mensagemBloqueioOu(error, "Não foi possível atualizar a sessão.") };
  }

  if (aplicarSerie && sessaoAntes.recorrencia_id) {
    const erroSerie = await propagarDataHorarioParaSerie({
      supabase,
      recorrenciaId: sessaoAntes.recorrencia_id,
      sessaoEditadaId: sessaoId,
      paciente: sessaoAntes.paciente,
      dataAntiga: sessaoAntes.data,
      dataNova: novaData,
      horarioMudou: sessaoAntes.horario?.slice(0, 5) !== novoHorario.slice(0, 5),
      novoHorario,
    });
    if (erroSerie) {
      return { error: erroSerie };
    }
  }

  revalidatePath("/agenda");
  revalidatePath("/painel");
  revalidatePath("/recorrencias");
  redirect(formData.get("voltar_para") || "/agenda");
}

// Remarcação pelo arrastar-e-soltar da Agenda: só data e horário. Não redireciona
// — a própria tela volta atualizada na resposta.
export async function remarcarSessao(sessaoId, { data, horario, aplicarSerie }) {
  const erroValidacao = validarRemarcacao({ data, horario });
  if (erroValidacao) {
    return { error: erroValidacao };
  }

  const supabase = await createClient();
  const { data: sessaoAntes, error: erroSessaoAntes } = await supabase
    .from("Sessao")
    .select("data, horario, status, paciente, recorrencia_id, Realizado")
    .eq("id", sessaoId)
    .single();

  if (erroSessaoAntes) {
    return { error: "Não foi possível carregar a sessão." };
  }

  if (!podeArrastar({ realizado: sessaoAntes.Realizado, status: sessaoAntes.status })) {
    // A tela estava desatualizada: devolve a agenda como está agora.
    revalidatePath("/agenda");
    return {
      error: sessaoAntes.Realizado
        ? "Esta sessão já foi registrada como realizada e não pode ser remarcada."
        : "Esta sessão não pode ser remarcada.",
    };
  }

  const { error } = await supabase.from("Sessao").update({ data, horario }).eq("id", sessaoId);

  if (error) {
    return { error: mensagemBloqueioOu(error, "Não foi possível remarcar a sessão.") };
  }

  let erroSerie = null;
  if (aplicarSerie && sessaoAntes.recorrencia_id) {
    erroSerie = await propagarDataHorarioParaSerie({
      supabase,
      recorrenciaId: sessaoAntes.recorrencia_id,
      sessaoEditadaId: sessaoId,
      paciente: sessaoAntes.paciente,
      dataAntiga: sessaoAntes.data,
      dataNova: data,
      horarioMudou: sessaoAntes.horario?.slice(0, 5) !== horario.slice(0, 5),
      novoHorario: horario,
    });
  }

  revalidatePath("/agenda");
  revalidatePath("/painel");
  revalidatePath("/recorrencias");
  return erroSerie ? { error: erroSerie } : { ok: true };
}

// Desloca e/ou atualiza o horário das demais sessões futuras e ainda não
// realizadas do mesmo paciente na recorrência — não recalcula a série do zero.
// Semanal e quinzenal andam a mesma quantidade de dias; mensal vai para o novo
// dia do mês (deslocarDataDaSerie). `paciente` é o da sessão antes da alteração:
// uma sessão da série pode ter sido passada para outro paciente, e a série só
// muda de dia/horário quando o paciente é o dono dela. Devolve o erro ou null.
async function propagarDataHorarioParaSerie({
  supabase,
  recorrenciaId,
  sessaoEditadaId,
  paciente,
  dataAntiga,
  dataNova,
  horarioMudou,
  novoHorario,
}) {
  if (dataAntiga === dataNova && !horarioMudou) return null;

  const falhou = "A sessão foi alterada, mas não foi possível atualizar o restante da série. Confira a Agenda.";

  // Lida antes de mexer nas sessões: a frequência decide como elas se deslocam.
  const { data: recorrencia, error: erroRecorrencia } = await supabase
    .from("Recorrencia")
    .select("frequencia, gerado_ate, paciente")
    .eq("id", recorrenciaId)
    .single();

  if (erroRecorrencia) return falhou;

  const troca = { frequencia: recorrencia.frequencia, de: dataAntiga, para: dataNova };

  let consulta = supabase
    .from("Sessao")
    .select("id, data")
    .eq("recorrencia_id", recorrenciaId)
    .eq("Realizado", false)
    .gte("data", dataAntiga)
    .neq("id", sessaoEditadaId);
  if (paciente != null) consulta = consulta.eq("paciente", paciente);
  const { data: futuras, error } = await consulta;

  if (error || !futuras) return falhou;

  for (const futura of futuras) {
    const { error: erroFutura } = await supabase
      .from("Sessao")
      .update({
        data: deslocarDataDaSerie(futura.data, troca),
        horario: novoHorario,
      })
      .eq("id", futura.id);
    if (erroFutura) return falhou;
  }

  if (recorrencia.paciente != null && String(paciente) !== String(recorrencia.paciente)) return null;

  // O registro da série precisa acompanhar, senão as próximas sessões geradas
  // voltam para o dia e o horário antigos.
  const { error: erroAjuste } = await supabase
    .from("Recorrencia")
    .update(ajusteDaSerie({ ...troca, novoHorario, geradoAte: recorrencia.gerado_ate }))
    .eq("id", recorrenciaId);

  return erroAjuste ? falhou : null;
}

export async function cancelarSessao(sessaoId, prevState, formData) {
  const supabase = await createClient();

  const { data: sessaoAtual, error: erroSessaoAtual } = await supabase
    .from("Sessao")
    .select("data, paciente, recorrencia_id, Realizado")
    .eq("id", sessaoId)
    .single();

  if (erroSessaoAtual) {
    throw new Error(erroSessaoAtual.message);
  }

  if (sessaoAtual.Realizado) {
    return { error: "Esta sessão já foi registrada como realizada e não pode ser cancelada." };
  }

  const aplicarSerie = formData?.get?.("aplicar_serie") === "true";
  const voltarPara = formData?.get?.("voltar_para") || "/agenda";

  // "Esta e todas as futuras": reaproveita cancelarRecorrencia, que cancela as
  // sessões não realizadas deste paciente na série, da data desta em diante
  // (inclusive esta, mesmo que a data já tenha passado), e desativa a série se
  // ela for dele.
  if (aplicarSerie && sessaoAtual.recorrencia_id) {
    const { error: erroSerie } = await cancelarRecorrencia(sessaoAtual.recorrencia_id, {
      desde: sessaoAtual.data,
      paciente: sessaoAtual.paciente,
    });
    if (erroSerie) {
      return { error: erroSerie };
    }
    revalidatePath("/agenda");
    revalidatePath("/painel");
    redirect(voltarPara);
  }

  const { data: alocacoes, error: erroAlocacoes } = await supabase
    .from("RecebimentoSessao")
    .select("id")
    .eq("sessao", sessaoId);

  if (erroAlocacoes) {
    throw new Error(erroAlocacoes.message);
  }

  if (alocacoes.length > 0) {
    return { error: "Esta sessão já tem recebimento aplicado. Desfaça a alocação no recebimento antes de cancelar." };
  }

  // Sem recebimento vinculado (checado acima): apaga de vez em vez de marcar
  // "Cancelada" — não há razão pra manter a linha acumulando na tabela.
  const { error } = await supabase.from("Sessao").delete().eq("id", sessaoId);

  if (error) {
    return { error: mensagemBloqueioOu(error, "Não foi possível cancelar a sessão.") };
  }

  revalidatePath("/agenda");
  revalidatePath("/painel");
  redirect(voltarPara);
}

export async function marcarAtendimentoRealizado(sessaoId, prevState, formData) {
  const supabase = await createClient();

  const { error } = await supabase
    .from("Sessao")
    .update({
      status: "Realizada",
      Realizado: true,
      anotacoes: formData.get("anotacoes") || null,
    })
    .eq("id", sessaoId);

  if (error) {
    return { error: "Não foi possível registrar o atendimento." };
  }

  if (formData.get("pagou") === "on") {
    const { data: sessaoAtual, error: erroSessaoAtual } = await supabase
      .from("Sessao")
      .select("paciente, valor, RecebimentoSessao(valor_aplicado)")
      .eq("id", sessaoId)
      .single();

    if (erroSessaoAtual) {
      return { error: "Não foi possível carregar a sessão." };
    }

    const valorRecebido = (sessaoAtual.RecebimentoSessao ?? []).reduce((soma, r) => soma + Number(r.valor_aplicado), 0);
    const saldoDevedor = Number(sessaoAtual.valor) - valorRecebido;

    const { error: erroRecebimento } = await criarRecebimento(supabase, {
      pacienteId: sessaoAtual.paciente,
      responsavelFinanceiroId: Number(formData.get("responsavel_financeiro")),
      sessoes: [{ id: sessaoId, valor: saldoDevedor }],
      valorTotal: saldoDevedor,
      contaId: Number(formData.get("conta")),
      formaPagamento: formData.get("forma_pagamento"),
      dataRecebimento: formData.get("data_pagamento"),
    });

    if (erroRecebimento) {
      return { error: erroRecebimento };
    }

    // Receita Saúde automático: roda depois da resposta, só com o recebimento já gravado. O dono é
    // o usuário da sessão; falha ao lê-lo só vira log e nunca muda o resultado.
    try {
      const { data: dadosUsuario } = await supabase.auth.getUser();
      const owner = dadosUsuario?.user?.id;
      if (owner) after(() => dispararAposRecebimento(owner));
    } catch (erro) {
      console.error(`[receita-saude] gatilho não agendado: ${erro?.message ?? erro}`);
    }
  }

  revalidatePath("/agenda");
  revalidatePath("/financeiro");
  revalidatePath("/painel");
  redirect(formData.get("voltar_para") || "/agenda?registrado=1");
}
