import { createClient } from "@/lib/supabase/server";
import { calcularProximaData } from "@/lib/recorrencia-datas";
import { hojeISO } from "@/lib/periodo-agenda";

const MESES_DE_HORIZONTE = 3;

// Data alvo (yyyy-mm-dd) até onde as recorrências devem sempre ter sessões
// geradas: hoje + 3 meses. Recalculada a cada chamada, não é um valor fixo.
export function horizonteAtual() {
  const hoje = new Date(`${hojeISO()}T00:00:00Z`);
  const alvo = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() + MESES_DE_HORIZONTE, hoje.getUTCDate()));
  return alvo.toISOString().slice(0, 10);
}

// Gera (insere) todas as sessões entre recorrencia.gerado_ate (exclusive) e
// ateISO (inclusive), e avança gerado_ate até a última data gerada.
export async function gerarSessoesAteHorizonte(recorrencia, ateISO) {
  const supabase = await createClient();

  const { data: pacienteRow, error: erroPaciente } = await supabase
    .from("Paciente")
    .select("valor_sessao")
    .eq("id", recorrencia.paciente)
    .single();

  if (erroPaciente) throw new Error(erroPaciente.message);

  const novasSessoes = [];
  let dataCursor = recorrencia.gerado_ate;
  let proxima = calcularProximaData(dataCursor, recorrencia.frequencia, recorrencia.data_inicio);

  while (proxima <= ateISO) {
    novasSessoes.push({
      paciente: recorrencia.paciente,
      data: proxima,
      horario: recorrencia.horario,
      duracao_min: recorrencia.duracao_min,
      tipo_sessao: recorrencia.tipo_sessao,
      valor: Number(pacienteRow.valor_sessao),
      status: "Marcada",
      Realizado: false,
      recorrencia_id: recorrencia.id,
    });
    dataCursor = proxima;
    proxima = calcularProximaData(dataCursor, recorrencia.frequencia, recorrencia.data_inicio);
  }

  if (novasSessoes.length > 0) {
    const { error } = await supabase.from("Sessao").insert(novasSessoes);
    if (error) throw new Error(error.message);
  }

  if (dataCursor !== recorrencia.gerado_ate) {
    const { error: erroUpdate } = await supabase
      .from("Recorrencia")
      .update({ gerado_ate: dataCursor })
      .eq("id", recorrencia.id);
    if (erroUpdate) throw new Error(erroUpdate.message);
  }

  return novasSessoes.length;
}

// "Cron preguiçoso": chamado no carregamento da Agenda/Painel. Sem scheduler
// de verdade no app ainda, então a renovação acontece na primeira tela
// visitada depois que o horizonte de uma recorrência encolhe.
export async function garantirRecorrenciasEstendidas() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const ateISO = horizonteAtual();

  const { data: recorrencias, error } = await supabase
    .from("Recorrencia")
    .select("id, paciente, frequencia, horario, duracao_min, tipo_sessao, data_inicio, gerado_ate, Paciente!inner(ativo)")
    .eq("owner", user.id)
    .eq("ativa", true)
    .eq("Paciente.ativo", true)
    .lt("gerado_ate", ateISO);

  if (error) throw new Error(error.message);

  for (const recorrencia of recorrencias) {
    await gerarSessoesAteHorizonte(recorrencia, ateISO);
  }
}
