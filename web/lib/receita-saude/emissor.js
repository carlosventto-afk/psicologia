// Regras do emissor do Receita Saúde (linha de ReceitaSaudeEmissor).
// Imports relativos, para rodar sob `node --test` sem o alias "@/".

/**
 * O emissor está ativo no ambiente atual da Rebots quando já foi cadastrado lá
 * (`issuer_code`, `emissor_ativo_em`), foi ativado NESTE ambiente (um emissor ativado no
 * sandbox conta como inativo em produção e pede nova ativação) e não tem bloqueio gravado.
 * Mesmos critérios que `enviarRecibo` (emissao.js) aplica antes de chamar a Rebots. Não confere
 * `modo` nem `emissao_automatica`: quem chama decide.
 * @param {object|null|undefined} emissor linha de ReceitaSaudeEmissor
 * @param {string} ambiente "sandbox" | "producao"
 * @returns {boolean}
 */
export function emissorAtivoNoAmbiente(emissor, ambiente) {
  return Boolean(
    emissor &&
      ambiente &&
      emissor.issuer_code &&
      emissor.emissor_ativo_em &&
      emissor.emissor_ambiente === ambiente &&
      !emissor.bloqueio_codigo,
  );
}
