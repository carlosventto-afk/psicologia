// Texto, em português, para uma falha do cliente da Rebots que vai ao navegador (puro, testado).
//
// Nada do que a Rebots devolveu (mensagem, código de erro) entra aqui: o texto sai de um conjunto
// fixo, escolhido pelo TIPO da falha e pela OPERAÇÃO que foi pedida. O motivo detalhado fica no log
// do servidor (quem chama registra tipo, status e código) e, nos recibos, no aviso da lista.
// Imports relativos, para rodar sob `node --test` sem o alias "@/".

// Iguais em toda operação: a falha é da conversa com a Rebots, não do que se pediu.
const POR_TIPO = {
  temporario: "A Rebots não respondeu agora. Tente de novo em alguns minutos.",
  auth: "A PsiAgente não conseguiu se autenticar na Rebots. Avise o suporte da PsiAgente.",
  proibido: "A Rebots não autorizou esta operação para a PsiAgente. Avise o suporte da PsiAgente.",
};

// Recusa da Rebots (dados inválidos, conflito, inexistente...): o que dizer depende da operação.
const RECUSA_POR_OPERACAO = {
  ativar:
    "A Rebots recusou o cadastro do emissor. Confira o seu CPF e o seu registro profissional e tente de novo; se continuar, avise o suporte da PsiAgente.",
  desativar: "A Rebots recusou a desativação do emissor. Tente de novo; se continuar, avise o suporte da PsiAgente.",
  cancelar: "A Rebots recusou o cancelamento do recibo. O motivo aparece no aviso do recibo, na lista.",
};

const GENERICA = "A Rebots não concluiu a operação. Tente de novo; se continuar, avise o suporte da PsiAgente.";

const tem = (objeto, chave) => Object.hasOwn(objeto, chave);

/**
 * @param {{ tipo?: string }|null|undefined} falha o que o cliente da Rebots devolveu com ok:false
 * @param {"ativar"|"desativar"|"cancelar"|string} [operacao] o que se tentava fazer
 * @returns {string} sempre um texto fixo: nunca o texto nem o código da Rebots
 */
export function mensagemDaFalha(falha, operacao) {
  const tipo = falha?.tipo;
  if (typeof tipo === "string" && tem(POR_TIPO, tipo)) return POR_TIPO[tipo];
  if (typeof operacao === "string" && tem(RECUSA_POR_OPERACAO, operacao)) return RECUSA_POR_OPERACAO[operacao];
  return GENERICA;
}
