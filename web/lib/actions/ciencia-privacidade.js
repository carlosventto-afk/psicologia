"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { VERSAO_TEXTO } from "@/lib/privacidade-conteudo";

export async function registrarCienciaManual(pacienteId, prevState, formData) {
  const declarante = formData.get("declarante") === "responsavel" ? "responsavel" : "proprio";
  const nome = declarante === "responsavel" ? String(formData.get("nome_declarante") ?? "").trim() : null;

  if (declarante === "responsavel" && !nome) {
    return { error: "Informe o nome do responsável legal." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("registrar_ciencia_manual", {
    p_paciente_id: pacienteId,
    p_versao: VERSAO_TEXTO,
    p_declarante: declarante,
    p_nome: nome,
  });

  if (error) return { error: "Não foi possível registrar a ciência." };

  revalidatePath(`/pacientes/${pacienteId}`);
  return { registrado: true };
}
