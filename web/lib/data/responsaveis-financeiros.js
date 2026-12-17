import { createClient } from "@/lib/supabase/server";
import { normalizarIds, normalizarIdsLista } from "@/lib/normalizar-ids";

// Campos do responsavel lidos a partir do vinculo. O documento vem da ficha de
// paciente de quem paga, quando ele tambem e paciente.
export const CAMPOS_VINCULO_RESPONSAVEL =
  "paciente, principal, ResponsavelFinanceiro!inner(id, nome, cpf_cnpj, telefone, email, paciente_vinculado, Paciente:paciente_vinculado(documento, nota_por_sessao))";

export function responsavelDoVinculo(v) {
  const r = v.ResponsavelFinanceiro;
  return normalizarIds(
    {
      id: r.id,
      nome: r.nome,
      cpf_cnpj: r.cpf_cnpj,
      telefone: r.telefone,
      email: r.email,
      paciente_vinculado: r.paciente_vinculado,
      documento: r.Paciente?.documento,
      nota_por_sessao: r.Paciente?.nota_por_sessao === true,
      principal: v.principal === true,
      eh_proprio: r.paciente_vinculado != null && Number(r.paciente_vinculado) === Number(v.paciente),
    },
    ["id", "paciente_vinculado"]
  );
}

export async function listarResponsaveisDoPaciente(pacienteId) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("PacienteResponsavelFinanceiro")
    .select(CAMPOS_VINCULO_RESPONSAVEL)
    .eq("paciente", pacienteId);

  if (error) throw new Error(error.message);

  return data.map(responsavelDoVinculo);
}

export async function listarResponsaveisParaVincular(pacienteId) {
  const supabase = await createClient();
  const { data: jaVinculados, error: erroVinculados } = await supabase
    .from("PacienteResponsavelFinanceiro")
    .select("responsavel")
    .eq("paciente", pacienteId);

  if (erroVinculados) throw new Error(erroVinculados.message);

  const idsVinculados = jaVinculados.map((v) => v.responsavel);

  let query = supabase.from("ResponsavelFinanceiro").select("id, nome").order("nome");
  if (idsVinculados.length > 0) query = query.not("id", "in", `(${idsVinculados.join(",")})`);

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  return normalizarIdsLista(data, ["id"]);
}

export async function listarResponsaveisFinanceiros() {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ResponsavelFinanceiro")
    .select("id, nome, cpf_cnpj, telefone, email, PacienteResponsavelFinanceiro(paciente)")
    .order("nome");

  if (error) throw new Error(error.message);

  return data.map((r) =>
    normalizarIds(
      {
        id: r.id,
        nome: r.nome,
        cpf_cnpj: r.cpf_cnpj,
        telefone: r.telefone,
        email: r.email,
        qtd_pacientes: r.PacienteResponsavelFinanceiro?.length ?? 0,
      },
      ["id"]
    )
  );
}

export async function buscarResponsavelFinanceiro(id) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ResponsavelFinanceiro")
    .select("id, nome, cpf_cnpj, telefone, email, paciente_vinculado, PacienteResponsavelFinanceiro(Paciente(id, nome))")
    .eq("id", id)
    .single();

  if (error) throw new Error(error.message);

  return {
    ...normalizarIds(
      { id: data.id, nome: data.nome, cpf_cnpj: data.cpf_cnpj, telefone: data.telefone, email: data.email, paciente_vinculado: data.paciente_vinculado },
      ["id", "paciente_vinculado"]
    ),
    pacientes: normalizarIdsLista(
      (data.PacienteResponsavelFinanceiro ?? []).map((v) => v.Paciente),
      ["id"]
    ),
  };
}
