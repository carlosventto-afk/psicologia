import { createClient } from "@/lib/supabase/server";

export async function listarCienciasDoPaciente(pacienteId) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("CienciaPrivacidade")
    .select("id, versao_texto, metodo, declarante, nome_declarante, registrado_em")
    .eq("paciente_id", pacienteId)
    .order("registrado_em", { ascending: false });

  if (error) throw new Error(error.message);
  return data ?? [];
}
