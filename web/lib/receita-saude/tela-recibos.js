// Linhas da lista de recibos da tela /receita-saude, decididas aqui (puro, testado). O resultado é só
// dado simples (textos, datas já em dd/mm/aaaa, booleanos) e vai do servidor para os componentes:
// NÃO leva pdf_base64, CPFs, e-mail, telefone, chave nem nada cru da Rebots, só o que a tela mostra.
// Imports relativos, para rodar sob `node --test` sem o alias "@/".

import { formatarDataBR } from "../carne-leao-txt.js";
import { formatarMoeda } from "../formatar-moeda.js";
import { diffDias } from "../periodo-agenda.js";
import { acoesDoRecibo, reciboOcupaOLugar } from "./acoes-recibo.js";
import { PRAZO_CANCELAMENTO_DIAS } from "./constantes.js";
import { dataBrasilia } from "./consumo.js";

// tom: neutro (em andamento), ok, erro ou cinza (encerrado).
const STATUS = {
  fila: { rotulo: "Na fila", tom: "neutro", ajuda: "Será enviado à Receita na próxima varredura (a cada hora)." },
  processando: { rotulo: "Em processamento", tom: "neutro", ajuda: "Aguardando a resposta da Receita." },
  emitido: { rotulo: "Emitido", tom: "ok", ajuda: null },
  erro: { rotulo: "Erro", tom: "erro", ajuda: null },
  cancelando: { rotulo: "Cancelando", tom: "neutro", ajuda: "Aguardando a Receita confirmar o cancelamento." },
  cancelado: { rotulo: "Cancelado", tom: "cinza", ajuda: null },
};

const ERRO_SEM_TEXTO = "Não foi possível emitir o recibo. A Receita não informou o motivo.";

// "123" -> 123; qualquer outra coisa (vazio, zero, negativo, decimal, notação científica, texto
// misturado) -> null. É o que a rota do PDF aceita como id do recibo.
export function idDoReciboNaRota(valor) {
  if (typeof valor !== "string" || !/^[1-9]\d{0,14}$/.test(valor)) return null;
  const id = Number(valor);
  return Number.isSafeInteger(id) ? id : null;
}

// Instante ISO -> "dd/mm/aaaa" no dia de Brasília; vazio ou inválido -> null.
export function dataBRDeInstante(iso) {
  if (!iso) return null;
  try {
    return formatarDataBR(dataBrasilia(iso));
  } catch {
    return null;
  }
}

// Data pura ("YYYY-MM-DD", como a coluna `date`) -> "dd/mm/aaaa"; vazio -> null.
export function dataBRDeDia(dia) {
  const texto = String(dia ?? "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(texto) ? formatarDataBR(texto) : null;
}

/**
 * A emissão passou do prazo em que a Receita aceita o cancelamento? (dias corridos desde o dia da
 * emissão, em Brasília). Só avisa: a tela continua oferecendo Cancelar, porque a data de referência
 * do prazo é da Receita e a ação do servidor mostra a recusa dela. Sem data válida: false.
 * @param {string|null} emitidoEm instante ISO da emissão
 * @param {string} hoje "YYYY-MM-DD" (hojeISO())
 */
export function cancelamentoForaDoPrazo(emitidoEm, hoje) {
  if (!emitidoEm) return false;
  try {
    return diffDias(dataBrasilia(emitidoEm), hoje) > PRAZO_CANCELAMENTO_DIAS;
  } catch {
    return false;
  }
}

// Recibos que já têm um recibo MAIS NOVO ocupando o mesmo pagamento (mesmo recebimento e paciente).
// A lista vem do mais novo para o mais antigo e é cortada pelo mais antigo, então um recibo mais
// novo do mesmo pagamento sempre está na lista quando o antigo está. Sem recebimento (excluído)
// não há como casar: não conta.
function idsJaRefeitos(recibos) {
  const refeitos = new Set();
  for (const antigo of recibos) {
    if (antigo.recebimento == null || antigo.paciente == null) continue;
    const novo = recibos.find(
      (r) =>
        Number(r.id) > Number(antigo.id) &&
        Number(r.recebimento) === Number(antigo.recebimento) &&
        Number(r.paciente) === Number(antigo.paciente) &&
        reciboOcupaOLugar(r),
    );
    if (novo) refeitos.add(antigo.id);
  }
  return refeitos;
}

/**
 * @param {object[]} recibos linhas de listarRecibos (sem o PDF)
 * @param {{ ambienteAtual?: string|null, hoje: string }} contexto `ambienteAtual`: "sandbox" |
 *   "producao" | null (integração sem configuração); `hoje`: "YYYY-MM-DD" em Brasília
 * @returns {object[]} uma linha por recibo, na ordem recebida
 */
export function linhasDosRecibos(recibos, { ambienteAtual = null, hoje } = {}) {
  const lista = Array.isArray(recibos) ? recibos : [];
  const refeitos = idsJaRefeitos(lista);

  return lista.map((r) => {
    const status = STATUS[r.status] ?? { rotulo: String(r.status ?? ""), tom: "neutro", ajuda: null };
    const refeito = refeitos.has(r.id);
    const acoes = acoesDoRecibo(r, { ambienteAtual, refeito });

    return {
      id: r.id,
      status: r.status,
      statusRotulo: status.rotulo,
      statusTom: status.tom,
      statusAjuda: status.ajuda,
      sandbox: r.ambiente === "sandbox",
      pagador: r.pagador_nome || "Pagador não informado",
      valor: formatarMoeda(r.valor),
      dataPagamento: dataBRDeDia(r.data_pagamento),
      emitidoEm: dataBRDeInstante(r.emitido_em),
      canceladoEm: dataBRDeInstante(r.cancelado_em),
      motivoCancelamento: r.status === "cancelado" ? r.motivo_cancelamento || null : null,
      // Textos já em português (erros.js): o erro do recibo e a última falha de cancelamento/entrega.
      erro: r.status === "erro" ? r.erro_mensagem || ERRO_SEM_TEXTO : null,
      erroReenviavel: r.status === "erro" && r.erro_reenviavel === true,
      aviso: r.status === "emitido" && r.ultimo_erro ? r.ultimo_erro : null,
      acoes,
      refeito: refeito && (r.status === "cancelado" || r.status === "erro"),
      // Recibo de outro ambiente (teste x produção): cancelar e reemitir ficam indisponíveis.
      foraDoAmbiente: Boolean(ambienteAtual) && r.ambiente !== ambienteAtual,
      cancelamentoForaDoPrazo: r.status === "emitido" && cancelamentoForaDoPrazo(r.emitido_em, hoje),
    };
  });
}
