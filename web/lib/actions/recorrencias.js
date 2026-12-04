"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { mensagemBloqueioOu, primeiraCobrancaAberta } from "@/lib/cobranca";
import { hojeISO } from "@/lib/periodo-agenda";

// Devolve { error } (null em caso de sucesso). Nada e alterado se alguma
// sessao a apagar estiver em cobranca aberta. `desde` e `paciente` são os da sessão
// de onde partiu o "esta e todas as futuras"; sem eles (tela de Recorrências), vale
// de hoje e para o paciente da série.
export async function cancelarRecorrencia(recorrenciaId, { desde, paciente } = {}) {
  const supabase = await createClient();
  const inicio = desde ?? hojeISO();

  const { data: serie, error: erroSerie } = await supabase
    .from("Recorrencia")
    .select("paciente")
    .eq("id", recorrenciaId)
    .single();

  if (erroSerie) {
    return { error: "Não foi possível cancelar a recorrência." };
  }

  // Uma sessão da série pode ter sido passada para outro paciente: só se apaga o
  // que é do paciente em questão, e a série só é desativada se for a dele.
  const alvo = paciente ?? serie.paciente;
  const ehDoDono = serie.paciente == null || String(alvo) === String(serie.paciente);

  // Só mexe em sessões ainda não realizadas — as realizadas ficam.
  let consulta = supabase
    .from("Sessao")
    .select("id, data, RecebimentoSessao(id), CobrancaSessao(ativa, Cobranca(id, situacao))")
    .eq("recorrencia_id", recorrenciaId)
    .eq("Realizado", false)
    .gte("data", inicio);
  if (alvo != null) consulta = consulta.eq("paciente", alvo);
  const { data: futuras, error: erroFuturas } = await consulta;

  if (erroFuturas || !futuras) {
    return { error: "Não foi possível cancelar a recorrência." };
  }

  // Sessao em cobranca aberta nao pode ser apagada nem cancelada (trigger):
  // aborta antes de desativar a serie, pra nao deixar a serie pela metade.
  for (const s of futuras) {
    const cobrancaId = primeiraCobrancaAberta(s.CobrancaSessao);
    if (cobrancaId !== null) {
      return {
        error: `Não foi possível cancelar a recorrência: a sessão de ${s.data} está na cobrança #${cobrancaId} (aberta). Cancele ou receba a cobrança antes.`,
      };
    }
  }

  if (ehDoDono) {
    const { error: erroRecorrencia } = await supabase
      .from("Recorrencia")
      .update({ ativa: false, cancelada_em: new Date().toISOString() })
      .eq("id", recorrenciaId);

    if (erroRecorrencia) {
      return { error: "Não foi possível cancelar a recorrência." };
    }
  }

  const semRecebimento = futuras.filter((s) => (s.RecebimentoSessao ?? []).length === 0).map((s) => s.id);
  const comRecebimento = futuras.filter((s) => (s.RecebimentoSessao ?? []).length > 0).map((s) => s.id);

  // Sem recebimento aplicado: apaga de vez — não há razão pra manter linha
  // "Cancelada" acumulando na tabela. Com recebimento: mantém e só marca como
  // cancelada, senão perderíamos o vínculo financeiro (FK bloquearia o delete).
  if (semRecebimento.length > 0) {
    const { error } = await supabase.from("Sessao").delete().in("id", semRecebimento);
    if (error) {
      return { error: mensagemBloqueioOu(error, "A recorrência foi desativada, mas não foi possível apagar todas as sessões futuras.") };
    }
  }
  if (comRecebimento.length > 0) {
    const { error } = await supabase.from("Sessao").update({ status: "Cancelada" }).in("id", comRecebimento);
    if (error) {
      return { error: mensagemBloqueioOu(error, "A recorrência foi desativada, mas não foi possível cancelar todas as sessões futuras.") };
    }
  }

  revalidatePath("/recorrencias");
  revalidatePath("/agenda");
  revalidatePath("/painel");
  return { error: null };
}

// Usada pelo botao da tela de recorrencias (form action sem estado): falha
// de forma visivel em vez de agir como se tudo tivesse dado certo.
export async function cancelarRecorrenciaForm(recorrenciaId) {
  const { error } = await cancelarRecorrencia(recorrenciaId);
  if (error) redirect(`/recorrencias?erro=${encodeURIComponent(error)}`);
}
