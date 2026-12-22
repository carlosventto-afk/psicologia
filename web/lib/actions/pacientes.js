"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { verificarVinculosPaciente } from "@/lib/data/pacientes";
import {
  MENSAGEM_PACIENTE_COM_RECIBOS,
  bloqueadoPorRecibosDaReceitaSaude,
  pacienteTemRecibosDaReceitaSaude,
} from "@/lib/receita-saude/paciente-com-recibos";

function dadosDoFormulario(formData) {
  return {
    nome: formData.get("nome"),
    apelido: formData.get("apelido") || null,
    data_nascimento: formData.get("data_nascimento") || null,
    telefone: formData.get("telefone"),
    email: formData.get("email"),
    endereco: formData.get("endereco") || null,
    consultorio: Number(formData.get("consultorio")),
    pacote: formData.get("pacote") ? Number(formData.get("pacote")) : null,
    valor_sessao: Number(formData.get("valor_sessao")),
    observacoes: formData.get("observacoes") || null,
    documento: formData.get("documento") || null,
    cpf: formData.get("cpf") || null,
    rg_numero: formData.get("rg_numero") || null,
    rg_data_expedicao: formData.get("rg_data_expedicao") || null,
    rg_orgao_emissor: formData.get("rg_orgao_emissor") || null,
    nota_por_sessao: formData.get("nota_por_sessao") === "on",
    nao_imprimir_na_nota: formData.get("nao_imprimir_na_nota") === "on",
    whatsapp_lembrete_opt_in: formData.get("whatsapp_lembrete_opt_in") === "on",
  };
}

export async function criarPaciente(prevState, formData) {
  const dados = dadosDoFormulario(formData);
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("Paciente")
    .insert(dados)
    .select("id")
    .single();

  if (error) {
    return { error: "Não foi possível salvar o paciente." };
  }

  const { data: responsavelProprio, error: erroResponsavel } = await supabase
    .from("ResponsavelFinanceiro")
    .insert({ nome: dados.nome, paciente_vinculado: data.id })
    .select("id")
    .single();

  if (erroResponsavel) {
    return { error: "Paciente criado, mas não foi possível provisionar o responsável financeiro próprio." };
  }

  const { error: erroVinculo } = await supabase
    .from("PacienteResponsavelFinanceiro")
    .insert({ paciente: data.id, responsavel: responsavelProprio.id });

  if (erroVinculo) {
    return { error: "Paciente criado, mas não foi possível vincular o responsável financeiro próprio." };
  }

  revalidatePath("/pacientes");
  redirect(`/pacientes/${data.id}`);
}

export async function atualizarPaciente(id, prevState, formData) {
  const dados = dadosDoFormulario(formData);
  const supabase = await createClient();

  const { error } = await supabase.from("Paciente").update(dados).eq("id", id);

  if (error) {
    return { error: "Não foi possível atualizar o paciente." };
  }

  revalidatePath("/pacientes");
  revalidatePath(`/pacientes/${id}`);
  redirect(`/pacientes/${id}`);
}

export async function excluirPaciente(id, prevState, formData) {
  const vinculos = await verificarVinculosPaciente(id);
  if (vinculos.length > 0) {
    return { bloqueado: true, vinculos };
  }

  const supabase = await createClient();

  // Recibos da Receita Saúde guardam o histórico fiscal e o banco não deixa apagar o paciente. Conferir
  // aqui, ANTES de qualquer escrita: recusar só no delete final deixaria o paciente sem o vínculo e
  // sem o responsável próprio, já apagados logo abaixo. Sem conseguir conferir, não apaga nada.
  try {
    if (await pacienteTemRecibosDaReceitaSaude(supabase, id)) return { error: MENSAGEM_PACIENTE_COM_RECIBOS };
  } catch {
    return { error: "Não foi possível excluir o paciente." };
  }

  const { data: responsavelProprio } = await supabase
    .from("ResponsavelFinanceiro")
    .select("id")
    .eq("paciente_vinculado", id)
    .maybeSingle();

  if (responsavelProprio) {
    const { error: erroVinculo } = await supabase
      .from("PacienteResponsavelFinanceiro")
      .delete()
      .or(`paciente.eq.${id},responsavel.eq.${responsavelProprio.id}`);

    if (erroVinculo) {
      return { error: "Não foi possível excluir o paciente." };
    }

    const { error: erroResponsavel } = await supabase
      .from("ResponsavelFinanceiro")
      .delete()
      .eq("id", responsavelProprio.id);

    if (erroResponsavel) {
      return { error: "Não foi possível excluir o paciente." };
    }
  }

  const { error } = await supabase.from("Paciente").delete().eq("id", id);

  if (error) {
    // Rede de segurança: recibo criado entre a conferência acima e este delete.
    if (bloqueadoPorRecibosDaReceitaSaude(error)) return { error: MENSAGEM_PACIENTE_COM_RECIBOS };
    return { error: "Não foi possível excluir o paciente." };
  }

  revalidatePath("/pacientes");
  redirect("/pacientes");
}

export async function desativarPaciente(id) {
  const supabase = await createClient();
  const { error } = await supabase.from("Paciente").update({ ativo: false }).eq("id", id);

  if (error) return;

  revalidatePath("/pacientes");
  revalidatePath(`/pacientes/${id}`);
}

export async function reativarPaciente(id) {
  const supabase = await createClient();
  const { error } = await supabase.from("Paciente").update({ ativo: true }).eq("id", id);

  if (error) return;

  revalidatePath("/pacientes");
  revalidatePath(`/pacientes/${id}`);
}
