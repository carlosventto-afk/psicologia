import { createClient } from "@/lib/supabase/server";
import { normalizarIds, normalizarIdsLista } from "@/lib/normalizar-ids";
import { formatarNomePaciente } from "@/lib/formatar-nome-paciente";
import { sessaoDocumentada } from "@/lib/nota-fiscal";
import { hojeISO } from "@/lib/periodo-agenda";

export async function listarPacientes({ busca = "", status = "ativos" } = {}) {
  const supabase = await createClient();

  let query = supabase.from("Paciente").select("id, nome, apelido, telefone, email, valor_sessao, ativo").order("nome");

  if (busca) query = query.or(`nome.ilike.%${busca}%,apelido.ilike.%${busca}%`);
  if (status === "ativos") query = query.eq("ativo", true);
  else if (status === "inativos") query = query.eq("ativo", false);

  const { data: pacientesBrutos, error } = await query;
  if (error) throw new Error(error.message);

  const pacientes = normalizarIdsLista(pacientesBrutos, ["id"]);
  if (pacientes.length === 0) return [];

  const ids = pacientes.map((p) => p.id);
  const hoje = hojeISO();

  // Realizado = false cobre tanto sessões marcadas quanto as antigas sem
  // status definido (legado); usar status = 'Marcada' deixaria de fora as
  // sessões antigas com status nulo.
  const { data: sessoesBrutas, error: erroSessoes } = await supabase
    .from("Sessao")
    .select("paciente, data, horario")
    .in("paciente", ids)
    .eq("Realizado", false)
    .gte("data", hoje)
    .order("data")
    .order("horario");

  if (erroSessoes) throw new Error(erroSessoes.message);

  const sessoes = normalizarIdsLista(sessoesBrutas, ["paciente"]);

  const proximaSessaoPorPaciente = {};
  for (const s of sessoes) {
    if (!proximaSessaoPorPaciente[s.paciente]) {
      proximaSessaoPorPaciente[s.paciente] = s;
    }
  }

  // Todo paciente ganha um ResponsavelFinanceiro "próprio" automaticamente
  // ao ser cadastrado (paciente_vinculado = ele mesmo) — só interessa aqui
  // mostrar um responsável de fato diferente do paciente (ex: dependente).
  const { data: vinculosBrutos, error: erroVinculos } = await supabase
    .from("PacienteResponsavelFinanceiro")
    .select("paciente, ResponsavelFinanceiro!inner(nome, paciente_vinculado)")
    .in("paciente", ids);

  if (erroVinculos) throw new Error(erroVinculos.message);

  const responsaveisPorPaciente = {};
  for (const v of vinculosBrutos) {
    const ehProprio = Number(v.ResponsavelFinanceiro.paciente_vinculado) === Number(v.paciente);
    if (ehProprio) continue;
    (responsaveisPorPaciente[v.paciente] ??= []).push(v.ResponsavelFinanceiro.nome);
  }

  return pacientes.map((p) => ({
    ...p,
    proxima_sessao: proximaSessaoPorPaciente[p.id] ?? null,
    responsaveis_financeiros: responsaveisPorPaciente[p.id] ?? [],
  }));
}

export async function listarPacientesParaSelect(excluirId, incluirId) {
  const supabase = await createClient();
  let query = supabase.from("Paciente").select("id, nome, apelido, pacote, valor_sessao").eq("ativo", true).order("nome");
  if (excluirId) query = query.neq("id", excluirId);

  const { data, error } = await query;

  if (error) throw new Error(error.message);
  const pacientes = normalizarIdsLista(data, ["id", "pacote"]);

  if (incluirId != null && !pacientes.some((p) => p.id === Number(incluirId))) {
    const { data: extra, error: erroExtra } = await supabase
      .from("Paciente")
      .select("id, nome, apelido, pacote, valor_sessao")
      .eq("id", incluirId)
      .maybeSingle();

    if (erroExtra) throw new Error(erroExtra.message);
    if (extra) {
      const extraNormalizado = normalizarIds(extra, ["id", "pacote"]);
      pacientes.push({ ...extraNormalizado, nome: `${extraNormalizado.nome} (inativo)` });
    }
  }

  return pacientes;
}

export async function verificarVinculosPaciente(id) {
  const supabase = await createClient();

  const [sessoes, recibos, recorrencias, recebimentos, cobrancas, responsavelProprio, anamnese] = await Promise.all([
    supabase.from("Sessao").select("id", { count: "exact", head: true }).eq("paciente", id),
    supabase.from("Recibo").select("id", { count: "exact", head: true }).eq("paciente", id),
    supabase.from("Recorrencia").select("id", { count: "exact", head: true }).eq("paciente", id),
    supabase.from("Recebimento").select("id", { count: "exact", head: true }).eq("paciente", id),
    supabase.from("Cobranca").select("id", { count: "exact", head: true }).eq("paciente", id),
    supabase.from("ResponsavelFinanceiro").select("id").eq("paciente_vinculado", id).maybeSingle(),
    supabase.from("Anamnese").select("id", { count: "exact", head: true }).eq("paciente", id),
  ]);

  if (sessoes.error) throw new Error(sessoes.error.message);
  if (recibos.error) throw new Error(recibos.error.message);
  if (recorrencias.error) throw new Error(recorrencias.error.message);
  if (recebimentos.error) throw new Error(recebimentos.error.message);
  if (cobrancas.error) throw new Error(cobrancas.error.message);
  if (responsavelProprio.error) throw new Error(responsavelProprio.error.message);
  if (anamnese.error) throw new Error(anamnese.error.message);

  const vinculos = [];
  if (sessoes.count > 0) vinculos.push({ tipo: "sessão(ões)", quantidade: sessoes.count });
  if (recibos.count > 0) vinculos.push({ tipo: "recibo(s)", quantidade: recibos.count });
  if (recorrencias.count > 0) vinculos.push({ tipo: "recorrência(s)", quantidade: recorrencias.count });
  if (recebimentos.count > 0) {
    vinculos.push({ tipo: "recebimento(s) (crédito antecipado)", quantidade: recebimentos.count });
  }
  if (cobrancas.count > 0) vinculos.push({ tipo: "cobrança(s)", quantidade: cobrancas.count });
  if (anamnese.count > 0) vinculos.push({ tipo: "anamnese (prontuário em guarda de 20 anos)", quantidade: anamnese.count });

  if (responsavelProprio.data) {
    const { data: outrosPacientes, error: erroOutros } = await supabase
      .from("PacienteResponsavelFinanceiro")
      .select("Paciente:paciente(nome, apelido)")
      .eq("responsavel", responsavelProprio.data.id)
      .neq("paciente", id);

    if (erroOutros) throw new Error(erroOutros.message);
    if (outrosPacientes.length > 0) {
      vinculos.push({
        tipo: "é responsável financeiro de",
        nomes: outrosPacientes.map((v) => formatarNomePaciente(v.Paciente.nome, v.Paciente.apelido)),
      });
    }
  }

  return vinculos;
}

export async function buscarPaciente(id) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("Paciente")
    .select(
      "id, nome, apelido, data_nascimento, telefone, email, endereco, observacoes, valor_sessao, consultorio, pacote, documento, cpf, rg_numero, rg_data_expedicao, rg_orgao_emissor, nota_por_sessao, nao_imprimir_na_nota, whatsapp_lembrete_opt_in, dependente, responsavel_financeiro, ativo, ResponsavelFinanceiro:responsavel_financeiro(nome)"
    )
    .eq("id", id)
    .single();

  if (error) throw new Error(error.message);

  const normalizado = normalizarIds(data, ["id", "consultorio", "pacote", "responsavel_financeiro"]);
  return {
    ...normalizado,
    responsavel_nome: data.ResponsavelFinanceiro?.nome ?? null,
  };
}

export async function listarSessoesDoPaciente(pacienteId) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("Sessao")
    .select("id, data, horario, status, tipo_sessao, valor, RecebimentoSessao(recebimento, valor_aplicado, NotaFiscal(status)), CobrancaSessao(ativa, cobranca, Cobranca(id, situacao, recebimento, NotaFiscal(status)))")
    .eq("paciente", pacienteId)
    .order("data", { ascending: false })
    .order("horario", { ascending: false });

  if (error) throw new Error(error.message);

  return normalizarIdsLista(data, ["id"]).map((s) => {
    const valorRecebido = (s.RecebimentoSessao ?? []).reduce((soma, r) => soma + Number(r.valor_aplicado), 0);
    const vinculoAberto = (s.CobrancaSessao ?? []).find((c) => c.ativa && c.Cobranca?.situacao === "aberta");
    return {
      id: s.id,
      data: s.data,
      horario: s.horario,
      status: s.status,
      documentada: sessaoDocumentada({ vinculos: s.CobrancaSessao, rateios: s.RecebimentoSessao }),
      cobranca_aberta_id: vinculoAberto ? Number(vinculoAberto.Cobranca.id) : null,
      tipo_sessao: s.tipo_sessao,
      valor: Number(s.valor),
      valor_recebido: valorRecebido,
      saldo_devedor: Number(s.valor) - valorRecebido,
      recebimento_id: s.RecebimentoSessao?.[0] ? Number(s.RecebimentoSessao[0].recebimento) : null,
    };
  });
}
