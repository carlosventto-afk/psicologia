// Mapa de erros da Rebots (ISSUE_ERROR_NN, documentação v2.1, página de erros).
// O código chega no `status_message` do callback. Para cada um:
//   - mensagem: texto em português para o profissional, com a ação corretiva;
//   - quem: de quem é a ação (profissional | psiagente | rebots);
//   - escopo: o que o erro impede
//       "emissor"    -> impede qualquer emissão deste profissional (grava bloqueio_*)
//       "plataforma" -> trava todos os profissionais (quem = psiagente)
//       "recibo"     -> só este recibo;
//   - reenviavel: se dá para reenviar com o mesmo receipt_id depois de corrigir.

const MAPA = {
  30: {
    quem: "psiagente",
    escopo: "plataforma",
    reenviavel: false,
    mensagem:
      "Não foi possível emitir o recibo: o certificado digital da PsiAgente expirou. O problema é da plataforma, não do seu cadastro. A equipe da PsiAgente foi avisada e vai resolver; você não precisa fazer nada.",
  },
  31: {
    quem: "profissional",
    escopo: "emissor",
    reenviavel: true,
    mensagem:
      "A procuração para a PsiAgente não foi concedida ou já expirou. Conceda (ou renove) a procuração no e-CAC para a PsiAgente e depois reenvie o recibo.",
  },
  32: {
    quem: "psiagente",
    escopo: "plataforma",
    reenviavel: true,
    mensagem:
      "Não foi possível emitir o recibo: a caixa postal da PsiAgente no e-CAC tem mensagens de leitura obrigatória pendentes na Receita Federal. O problema é da plataforma, não do seu cadastro. A equipe da PsiAgente foi avisada e vai resolver; depois disso o recibo poderá ser reenviado.",
  },
  35: {
    quem: "psiagente",
    escopo: "plataforma",
    reenviavel: true,
    mensagem:
      "Não foi possível emitir o recibo: o certificado digital da PsiAgente está corrompido. O problema é da plataforma, não do seu cadastro. A equipe da PsiAgente foi avisada e vai resolver; depois disso o recibo poderá ser reenviado.",
  },
  39: {
    quem: "profissional",
    escopo: "emissor",
    reenviavel: true,
    mensagem:
      "A verificação em duas etapas está ativada na sua conta gov.br e bloqueia o acesso automático ao Carnê-Leão Web. Desative a verificação em duas etapas da sua conta gov.br e tente de novo.",
  },
  40: {
    quem: "profissional",
    escopo: "emissor",
    reenviavel: true,
    mensagem:
      "A identificação do emitente não está configurada no Carnê-Leão Web. Complete o seu cadastro no Carnê-Leão Web e reenvie o recibo.",
  },
  42: {
    quem: "profissional",
    escopo: "emissor",
    reenviavel: true,
    mensagem:
      "O Receita Saúde não está habilitado para você no Carnê-Leão Web. Habilite o Receita Saúde no Carnê-Leão Web e reenvie o recibo.",
  },
  43: {
    quem: "profissional",
    escopo: "emissor",
    reenviavel: true,
    mensagem:
      "Nenhum registro profissional foi encontrado para a sua atividade. Cadastre o seu registro profissional (CRP) no Carnê-Leão Web e reenvie o recibo.",
  },
  44: {
    quem: "profissional",
    escopo: "emissor",
    reenviavel: true,
    mensagem:
      "Não foi possível localizar o seu registro de emitente no Carnê-Leão Web. Confira se o seu cadastro no Carnê-Leão Web está completo e reenvie o recibo.",
  },
  45: {
    quem: "profissional",
    escopo: "emissor",
    reenviavel: true,
    mensagem:
      "O registro profissional informado não confere com o do conselho. Corrija o número do registro (CRP) no seu cadastro, confira se ele está igual ao do conselho e reenvie o recibo.",
  },
  46: {
    quem: "profissional",
    escopo: "emissor",
    reenviavel: false,
    mensagem:
      "O CPF do profissional é inválido. Corrija o CPF no seu cadastro de emissor; como o CPF do emissor não pode ser alterado, será preciso ativar um novo emissor.",
  },
  50: {
    quem: "profissional",
    escopo: "recibo",
    reenviavel: false,
    mensagem:
      "O CPF do pagador não existe ou está irregular na Receita Federal. Corrija o CPF do pagador no cadastro.",
  },
  51: {
    quem: "profissional",
    escopo: "recibo",
    reenviavel: false,
    mensagem:
      "O CPF do beneficiário não existe ou está irregular na Receita Federal. Corrija o CPF do paciente no cadastro.",
  },
  52: {
    quem: "profissional",
    escopo: "recibo",
    reenviavel: false,
    mensagem:
      "O prazo do ano-calendário deste pagamento já encerrou, então a Receita não aceita mais o recibo. Este recibo não pode mais ser emitido.",
  },
  53: {
    quem: "rebots",
    escopo: "recibo",
    reenviavel: false,
    mensagem:
      "O serviço de emissão recusou o recibo porque o valor precisa ser maior que zero. Não depende de você; fale com o suporte da PsiAgente se o problema continuar.",
  },
  54: {
    quem: "rebots",
    escopo: "recibo",
    reenviavel: true,
    mensagem:
      "O serviço de emissão recusou o código de ocupação enviado. Não depende de você; fale com o suporte da PsiAgente se o problema continuar.",
  },
  55: {
    quem: "rebots",
    escopo: "recibo",
    reenviavel: true,
    mensagem:
      "O serviço de emissão recusou o recibo porque a data é posterior à data de hoje. Não depende de você; tente reenviar mais tarde e, se o problema continuar, fale com o suporte da PsiAgente.",
  },
  56: {
    quem: "rebots",
    escopo: "recibo",
    reenviavel: true,
    mensagem:
      "O serviço de emissão informou que o código de ocupação não está vinculado ao seu cadastro de emitente. Não depende de você; fale com o suporte da PsiAgente se o problema continuar.",
  },
  60: {
    quem: "profissional",
    escopo: "recibo",
    reenviavel: false,
    mensagem:
      "O prazo de 10 dias para cancelar este recibo passou, então não é mais possível cancelá-lo.",
  },
};

/**
 * Interpreta o `status_message` de um callback de erro da Rebots.
 * Nunca lança: texto sem código conhecido vira erro "da Rebots", não reenviável.
 * @param {string} statusMessage
 * @returns {{ codigo: string|null, mensagem: string, quem: "profissional"|"psiagente"|"rebots", escopo: "emissor"|"plataforma"|"recibo", reenviavel: boolean }}
 */
export function interpretarStatusMessage(statusMessage) {
  const texto = typeof statusMessage === "string" ? statusMessage.trim() : "";
  const achado = /ISSUE_ERROR_(\d+)/.exec(texto);
  const codigo = achado ? String(Number(achado[1])) : null;

  const conhecido = codigo !== null ? MAPA[codigo] : undefined;
  if (conhecido) return { codigo, ...conhecido };

  return {
    codigo,
    mensagem: texto
      ? `Não foi possível emitir o recibo. Resposta do serviço de emissão: ${texto}`
      : "Não foi possível emitir o recibo. O serviço de emissão não informou o motivo.",
    quem: "rebots",
    escopo: "recibo",
    reenviavel: false,
  };
}
