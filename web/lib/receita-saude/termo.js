// Rascunho — texto a ser revisado pelo dono antes da etapa 2 (produção).
//
// Texto do termo de autorização e do passo a passo da emissão automática do Receita Saúde.
// Dados puros (sem JSX), para o dono revisar num lugar só. Mudou o sentido do termo? Suba o
// TERMO_VERSAO em constantes.js: quem aceitou a versão anterior precisa aceitar de novo.
// Imports relativos, para rodar sob `node --test` sem o alias "@/".

import { formatarMoeda } from "../formatar-moeda.js";
import { PRECO_PROCESSAMENTO_CENTAVOS } from "./constantes.js";

// O CNPJ da PsiAgente (outorgada da procuração) ainda não foi informado: o dono preenche aqui antes
// da etapa 2. A tela mostra este texto como está.
export const CNPJ_DA_PSIAGENTE = "[CNPJ a preencher pelo dono]";

// Preço cobrado do profissional, sempre com o número vindo da constante única.
export const PRECO_POR_PROCESSAMENTO_TEXTO = `${formatarMoeda(
  PRECO_PROCESSAMENTO_CENTAVOS / 100,
)} por processamento (cada emissão ou cancelamento)`;

export const TERMO_TITULO = "Termo de autorização da emissão automática de recibos";

export const TERMO_ITENS = [
  {
    chave: "autorizacao",
    titulo: "Autorização",
    texto:
      "Autorizo a PsiAgente, por meio da empresa intermediária Rebots, a emitir e a cancelar Recibos Saúde em meu nome, usando a procuração que concedo no e-CAC. A PsiAgente não pede nem guarda a minha senha do gov.br.",
  },
  {
    chave: "dados",
    titulo: "O que é tratado",
    texto:
      "Para emitir cada recibo, a PsiAgente e a Rebots tratam os dados do pagamento e do paciente que o recibo exige: CPF do pagador e do beneficiário, valor, data e descrição do atendimento. Depois de emitido, o PDF do recibo é enviado ao pagador e uma cópia é enviada a mim.",
  },
  {
    chave: "responsabilidade",
    titulo: "Minha responsabilidade",
    texto:
      "Continuo responsável pelo conteúdo fiscal dos recibos (meu CPF e CRP, os valores e as datas) e por conferir os recibos emitidos. Se algo estiver errado, devo cancelar o recibo e emitir outro dentro do prazo da Receita.",
  },
  {
    chave: "preco",
    titulo: "Preço",
    texto: `O uso custa ${PRECO_POR_PROCESSAMENTO_TEXTO}. O consumo do mês aparece na tela do Receita Saúde.`,
  },
  {
    chave: "revogacao",
    titulo: "Como encerrar",
    texto:
      "Posso revogar a procuração a qualquer momento no e-CAC e posso voltar ao modo Exportação em arquivo nas configurações, sem perder os recibos já emitidos.",
  },
  {
    chave: "teste",
    titulo: "Ambiente de teste",
    texto:
      "O ambiente de teste (sandbox) serve apenas para experimentar: os recibos emitidos nele não têm validade fiscal e não são enviados a pacientes.",
  },
];

// Passo a passo dos itens do checklist (as chaves são as de checklistDoEmissor). Não há bloco para
// "liberado": a tela só abre o checklist para quem já está liberado. `link` é opcional:
// { href, rotulo } para uma tela do próprio sistema.
export const PASSO_A_PASSO = {
  cpf: {
    passos: ["Abra Meus Dados e preencha o seu CPF completo, sem erros de digitação."],
    link: { href: "/configuracoes/conta", rotulo: "Abrir Meus Dados" },
  },
  registro: {
    passos: ["Abra Meus Dados e preencha o seu registro no CRP, com a região e o número (exemplo: CRP 06/12345)."],
    link: { href: "/configuracoes/conta", rotulo: "Abrir Meus Dados" },
  },
  procuracao: {
    passos: [
      "Entre no e-CAC da Receita Federal com a sua conta gov.br de nível prata ou ouro.",
      "Confira se você já está cadastrado no Carnê-Leão Web do ano-calendário atual; se não estiver, conclua o cadastro lá.",
      `Cadastre uma procuração eletrônica para a PsiAgente, informando como outorgado o CNPJ ${CNPJ_DA_PSIAGENTE}.`,
      'Na procuração, selecione o serviço "IRPF - Carnê Leão Web" e escolha uma validade que cubra o período de uso.',
      "Volte aqui e marque que a procuração foi concedida.",
    ],
  },
  duas_etapas: {
    passos: [
      "Entre na sua conta gov.br e abra as configurações de segurança da conta.",
      "Desative a verificação em duas etapas (com ela ligada, o acesso automático ao Carnê-Leão Web não funciona).",
      "Volte aqui e marque que a verificação em duas etapas está desativada.",
    ],
  },
  termo: {
    passos: ["Leia o termo de autorização abaixo e marque que aceita."],
  },
};
