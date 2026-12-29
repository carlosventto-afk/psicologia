import { createClient } from "@/lib/supabase/server";
import { situacaoGuarda, montarExportacao } from "@/lib/guarda";

async function contar(supabase, tabela, coluna, id) {
  const { count, error } = await supabase.from(tabela).select("id", { count: "exact", head: true }).eq(coluna, id);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

// Situacao da guarda do prontuario de um paciente (ver lib/guarda.js).
export async function buscarGuardaPaciente(pacienteId) {
  const supabase = await createClient();
  const [sessoes, anamneses, paciente, ultimo] = await Promise.all([
    contar(supabase, "Sessao", "paciente", pacienteId),
    contar(supabase, "Anamnese", "paciente", pacienteId),
    supabase.from("Paciente").select("ativo").eq("id", pacienteId).single(),
    supabase.rpc("ultimo_registro_clinico", { p_paciente_id: pacienteId }),
  ]);
  if (paciente.error) throw new Error(paciente.error.message);
  if (ultimo.error) throw new Error(ultimo.error.message);

  return situacaoGuarda({
    temConteudoClinico: sessoes + anamneses > 0,
    ativo: paciente.data.ativo,
    ultimoRegistro: ultimo.data,
  });
}

const falha = (r) => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};

// Todos os dados de UM paciente do profissional logado (a RLS garante o escopo).
export async function buscarDadosParaExportacao(pacienteId) {
  const supabase = await createClient();
  const paciente = falha(await supabase.from("Paciente").select("*").eq("id", pacienteId).maybeSingle());
  if (!paciente) return null;

  const anamnese = falha(await supabase.from("Anamnese").select("*").eq("paciente", pacienteId).maybeSingle());
  const retornos = anamnese
    ? falha(await supabase.from("AnamneseFollowup").select("*").eq("anamnese", anamnese.id).order("criado_em"))
    : [];

  const [sessoes, responsaveis, cobrancas, recebimentos, recibos, ciencias] = await Promise.all([
    supabase
      .from("Sessao")
      .select("data, horario, duracao_min, tipo_sessao, status, anotacoes, Realizado, valor")
      .eq("paciente", pacienteId)
      .order("data"),
    supabase.from("PacienteResponsavelFinanceiro").select("ResponsavelFinanceiro:responsavel(nome)").eq("paciente", pacienteId),
    supabase.from("Cobranca").select("*").eq("paciente", pacienteId).order("created_at"),
    supabase.from("Recebimento").select("*").eq("paciente", pacienteId).order("created_at"),
    supabase.from("Recibo").select("*").eq("paciente", pacienteId).order("created_at"),
    supabase
      .from("CienciaPrivacidade")
      .select("versao_texto, metodo, declarante, nome_declarante, registrado_em")
      .eq("paciente_id", pacienteId)
      .order("registrado_em"),
  ]);

  return montarExportacao({
    exportado_em: new Date().toISOString(),
    paciente,
    anamnese: anamnese ? { ...anamnese, retornos } : null,
    sessoes: falha(sessoes),
    responsaveis_financeiros: falha(responsaveis).map((r) => r.ResponsavelFinanceiro?.nome).filter(Boolean),
    cobrancas: falha(cobrancas),
    recebimentos: falha(recebimentos),
    recibos: falha(recibos),
    ciencia_privacidade: falha(ciencias),
  });
}

export async function registrarExportacao(pacienteId) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("registrar_exportacao_paciente", { p_paciente_id: pacienteId });
  if (error) throw new Error(error.message);
}
