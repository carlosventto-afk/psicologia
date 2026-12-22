// Ações que a tela /receita-saude oferece em cada recibo, decididas aqui (puro, testado) e não
// dentro do JSX. Só importa módulos leves: o componente do navegador usa os rótulos e os textos do
// aviso de cancelamento daqui. A ação do servidor confere tudo de novo; isto só evita mostrar um
// botão que ela recusaria. Imports relativos, para rodar sob `node --test` sem o alias "@/".

import { formatarMoeda } from "../formatar-moeda.js";
import { PRAZO_CANCELAMENTO_DIAS, PRECO_PROCESSAMENTO_CENTAVOS, STATUS_QUE_OCUPAM } from "./constantes.js";

// O único texto de preço da tela: sem franquia, sem "excedente", sem pacote. O número vem da
// constante única (constantes.js).
export const PRECO_TEXTO = `${formatarMoeda(PRECO_PROCESSAMENTO_CENTAVOS / 100)} por emissão ou cancelamento`;

export const ACOES = {
  VER_PDF: "ver_pdf",
  REENVIAR_ENTREGA: "reenviar_entrega",
  REENVIAR_CORRIGIDO: "reenviar_corrigido",
  EMITIR_DE_NOVO: "emitir_de_novo",
  CANCELAR: "cancelar",
};

export const ROTULOS_ACAO = {
  [ACOES.VER_PDF]: "Ver PDF",
  [ACOES.REENVIAR_ENTREGA]: "Reenviar ao pagador",
  [ACOES.REENVIAR_CORRIGIDO]: "Reenviar corrigido",
  [ACOES.EMITIR_DE_NOVO]: "Emitir de novo",
  [ACOES.CANCELAR]: "Cancelar",
};

// Mesmo limite do motivo da ação cancelarReciboAcao (que recusa um texto maior).
export const MOTIVO_MAXIMO = 255;

// O recibo ocupa o lugar do pagamento: já tem recibo em andamento, válido ou corrigível.
// Mesmo critério do índice único `recibo_ocupa_lugar` da migration.
export function reciboOcupaOLugar(recibo) {
  if (STATUS_QUE_OCUPAM.includes(recibo?.status)) return true;
  return recibo?.status === "erro" && recibo?.erro_reenviavel === true;
}

/**
 * Ações de UM recibo, na ordem em que aparecem.
 *  - fila, processando, cancelando: nenhuma (é só esperar o resultado);
 *  - emitido: ver PDF; reenviar ao pagador (só produção, o sandbox nunca é entregue); cancelar;
 *  - erro corrigível: reenviar corrigido; erro definitivo: emitir de novo;
 *  - cancelado: ver PDF e emitir de novo.
 * As que mexem na Rebots (cancelar, reenviar corrigido, emitir de novo) só valem no ambiente atual
 * da API: o cliente fala com um ambiente por vez. `refeito` (já existe um recibo novo para o mesmo
 * pagamento) tira "Emitir de novo": o banco recusaria o segundo.
 * @param {object} recibo linha de ReciboReceitaSaude (só status, ambiente e erro_reenviavel são lidos)
 * @param {{ ambienteAtual?: string|null, refeito?: boolean }} [contexto]
 * @returns {string[]} valores de ACOES
 */
export function acoesDoRecibo(recibo, { ambienteAtual = null, refeito = false } = {}) {
  const noAmbiente = Boolean(ambienteAtual) && recibo?.ambiente === ambienteAtual;
  const lista = [];

  switch (recibo?.status) {
    case "emitido":
      lista.push(ACOES.VER_PDF);
      if (recibo.ambiente === "producao") lista.push(ACOES.REENVIAR_ENTREGA);
      if (noAmbiente) lista.push(ACOES.CANCELAR);
      break;
    case "cancelando":
      lista.push(ACOES.VER_PDF);
      break;
    case "cancelado":
      lista.push(ACOES.VER_PDF);
      if (noAmbiente && !refeito) lista.push(ACOES.EMITIR_DE_NOVO);
      break;
    case "erro":
      if (noAmbiente) {
        if (recibo.erro_reenviavel === true) lista.push(ACOES.REENVIAR_CORRIGIDO);
        else if (!refeito) lista.push(ACOES.EMITIR_DE_NOVO);
      }
      break;
    default:
      break;
  }
  return lista;
}

/**
 * Texto da confirmação de cancelamento: avisa que conta como processamento (preço da constante) e
 * do prazo da Receita. `prazoVencido` acrescenta o aviso de que a tentativa provavelmente falha e
 * também custa.
 * @param {{ prazoVencido?: boolean }} [opcoes]
 * @returns {string[]} um parágrafo por item
 */
export function textosDoCancelamento({ prazoVencido = false } = {}) {
  const itens = [
    `O cancelamento conta como um processamento (${PRECO_TEXTO}).`,
    `A Receita só aceita cancelar um recibo em até ${PRAZO_CANCELAMENTO_DIAS} dias depois da emissão.`,
  ];
  if (prazoVencido) {
    itens.push(
      `Este recibo foi emitido há mais de ${PRAZO_CANCELAMENTO_DIAS} dias: a Receita provavelmente vai recusar o cancelamento, e a tentativa também conta como processamento.`,
    );
  }
  return itens;
}
