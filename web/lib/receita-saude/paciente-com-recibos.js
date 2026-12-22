// Excluir um paciente que tem recibos da Receita Saúde automática (só servidor). O recibo guarda o
// histórico fiscal e a chave estrangeira ReciboReceitaSaude.paciente não tem exclusão em cascata de
// propósito: o banco recusa a exclusão do paciente (código 23503). Dois pontos de apoio para a ação
// mostrar o motivo em vez de "Não foi possível excluir o paciente.":
//   - pacienteTemRecibosDaReceitaSaude: conferência ANTES de qualquer escrita (a exclusão apaga os
//     vínculos do responsável próprio antes do delete final; recusar só no fim deixaria o paciente
//     pela metade);
//   - bloqueadoPorRecibosDaReceitaSaude: reconhece a recusa do banco, rede de segurança para a
//     corrida entre a conferência e o delete.
//
// Imports relativos, para rodar sob `node --test` sem o alias "@/".

export const MENSAGEM_PACIENTE_COM_RECIBOS =
  "Este paciente tem recibos da Receita Saúde automática e não pode ser excluído (o histórico fiscal precisa ser mantido).";

/**
 * O erro do banco é a violação da chave estrangeira dos recibos do Receita Saúde (23503 citando a
 * tabela "ReciboReceitaSaude" na mensagem ou nos detalhes)? Violações de outras tabelas, outros
 * códigos e valores que não são o erro do Supabase dão `false`.
 * @param {{ code?: string, message?: string, details?: string }|null|undefined} erro
 * @returns {boolean}
 */
export function bloqueadoPorRecibosDaReceitaSaude(erro) {
  if (!erro || typeof erro !== "object" || erro.code !== "23503") return false;
  return /ReciboReceitaSaude/i.test(`${erro.message ?? ""} ${erro.details ?? ""}`);
}

/**
 * O paciente tem algum recibo do Receita Saúde automática, em qualquer status? É a mesma condição
 * da chave estrangeira, então vale para fila, erro e cancelado também (não só para o emitido).
 * Só lê. Lança Error (com o código do banco, nunca a mensagem dele) se a consulta falhar: sem
 * saber, quem chama não deve apagar nada.
 * @param {object} supabase cliente com acesso de leitura aos recibos do profissional (RLS por dono)
 * @param {number|string} pacienteId
 * @returns {Promise<boolean>}
 */
export async function pacienteTemRecibosDaReceitaSaude(supabase, pacienteId) {
  const { data, error } = await supabase
    .from("ReciboReceitaSaude")
    .select("id")
    .eq("paciente", Number(pacienteId))
    .limit(1);
  if (error) {
    throw new Error(`Falha ao conferir os recibos do paciente (código ${error.code ?? "desconhecido"}).`);
  }
  return (data?.length ?? 0) > 0;
}
