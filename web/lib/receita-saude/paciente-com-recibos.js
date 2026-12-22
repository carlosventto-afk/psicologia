// Excluir um paciente que tem recibos da Receita Saúde automática (só servidor). O recibo guarda o
// histórico fiscal e a chave estrangeira ReciboReceitaSaude.paciente não tem exclusão em cascata de
// propósito: o banco recusa a exclusão do paciente (código 23503). Aqui só se reconhece essa recusa,
// para a ação mostrar o motivo em vez de "Não foi possível excluir o paciente."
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
