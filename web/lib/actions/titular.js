"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { PRAZO_GUARDA_ANOS } from "@/lib/guarda";

const MENSAGENS = {
  PACIENTE_ATIVO: "Desative o paciente antes de anonimizar.",
  GUARDA_VIGENTE: `O prontuário ainda está dentro do prazo de guarda de ${PRAZO_GUARDA_ANOS} anos.`,
  PACIENTE_NAO_ENCONTRADO: "Paciente não encontrado.",
};

export async function anonimizarPaciente(pacienteId) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("anonimizar_paciente", {
    p_paciente_id: pacienteId,
    p_prazo_anos: PRAZO_GUARDA_ANOS,
  });

  if (error) {
    const codigo = Object.keys(MENSAGENS).find((c) => error.message?.includes(c));
    return { error: codigo ? MENSAGENS[codigo] : "Não foi possível anonimizar o paciente." };
  }

  revalidatePath("/pacientes");
  revalidatePath(`/pacientes/${pacienteId}`);
  return { anonimizado: true };
}
