// Estado da tela /receita-saude (acompanhamento e consumo), decidido aqui (puro, testado) e não
// dentro do JSX: quem entra, as faixas de aviso, o "Emitir todos", as pendências com o link para
// corrigir o cadastro e o cartão do mês. O resultado é só dado simples e vai do servidor para os
// componentes: não leva CPF, CRP, token nem nada cru da Rebots.
// Imports relativos, para rodar sob `node --test` sem o alias "@/".

import { formatarMoeda } from "../formatar-moeda.js";
import { PRECO_TEXTO } from "./acoes-recibo.js";
import { emissorAtivoNoAmbiente } from "./emissor.js";
import { dataBRDeDia, dataBRDeInstante } from "./tela-recibos.js";

export { PRECO_TEXTO };

const MESES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];

// "2026-12" -> "dezembro de 2026". Formato inesperado volta como veio.
export function rotuloDoMes(mes) {
  const m = String(mes ?? "").match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  return m ? `${MESES[Number(m[2]) - 1]} de ${m[1]}` : String(mes ?? "");
}

const plural = (n, singular, pluralTexto) => `${n} ${n === 1 ? singular : pluralTexto}`;

/**
 * Quem pode ver a tela e o que ela mostra em cima da lista. A tela só abre com plano com
 * Carnê-Leão, recurso liberado e modo Emissão automática: nos outros casos a página manda para
 * /configuracoes/receita-saude (`acesso: "configurar"`).
 * @param {{ temCarneLeao?: boolean, emissor?: object|null, ambienteApi?: string|null }} entrada
 */
export function estadoDoAcompanhamento({ temCarneLeao, emissor, ambienteApi } = {}) {
  if (!temCarneLeao || emissor?.liberado !== true || emissor?.modo !== "rebots") {
    return { acesso: "configurar" };
  }
  const ambienteAtual = ambienteApi ?? null;
  const bloqueado = Boolean(emissor.bloqueio_codigo);

  return {
    acesso: "ok",
    ambienteAtual,
    configurado: ambienteAtual !== null,
    sandbox: ambienteAtual === "sandbox",
    emissaoAutomatica: emissor.emissao_automatica === true,
    // Pronto para emitir neste ambiente: ativado aqui e sem bloqueio (mesma regra das ações).
    emissorPronto: emissorAtivoNoAmbiente(emissor, ambienteAtual),
    // Texto já em português e com a ação corretiva (erros.js); nunca o payload cru da Rebots.
    bloqueio: bloqueado
      ? {
          mensagem: emissor.bloqueio_mensagem || "A Receita recusou a emissão por um problema no seu cadastro.",
          desde: dataBRDeInstante(emissor.bloqueio_em),
        }
      : null,
  };
}

/**
 * Aviso no alto da tela do Carnê-Leão, para quem escolheu a emissão automática (modo Rebots).
 * "automatico": o emissor está de fato ativo em PRODUÇÃO e sem bloqueio, então os recibos saem
 * sozinhos (com validade fiscal) e o arquivo serve só para conferência. "teste": o emissor está
 * ativo, mas no sandbox: os recibos não têm validade fiscal e o arquivo continua sendo a declaração
 * real, então a tela não pode dizer que a emissão automática é o caminho. "inativo": o modo foi
 * escolhido mas o emissor não está ativo (nunca ativado, desativado, ativado em outro ambiente,
 * bloqueado ou API sem ambiente configurado): dizer que os recibos estão saindo seria falso. null:
 * fora do modo Rebots.
 * @param {{ emissor?: object|null, ambienteApi?: string|null }} entrada
 * @returns {"automatico"|"teste"|"inativo"|null}
 */
export function avisoDoArquivoCarneLeao({ emissor, ambienteApi } = {}) {
  if (emissor?.modo !== "rebots") return null;
  if (!emissorAtivoNoAmbiente(emissor, ambienteApi)) return "inativo";
  return ambienteApi === "producao" ? "automatico" : "teste";
}

/**
 * "Emitir todos" (R20: não existe "Emitir" por recibo). Só aparece com a chave automática
 * desligada, o emissor pronto neste ambiente e algo a emitir: pagamentos válidos ainda sem recibo
 * ou recibos esperando na fila. Com a chave ligada os recibos nascem sozinhos.
 * @param {{ estado: object, elegiveis?: number, naFila?: number }} entrada
 * @returns {{ visivel: boolean, aguardando: number }} `aguardando`: pagamentos + recibos na fila
 */
export function emitirTodosDisponivel({ estado, elegiveis = 0, naFila = 0 }) {
  const aguardando = Math.max(0, Number(elegiveis) || 0) + Math.max(0, Number(naFila) || 0);
  const visivel = estado?.acesso === "ok" && !estado.emissaoAutomatica && estado.emissorPronto && aguardando > 0;
  return { visivel, aguardando };
}

// Recibos esperando na fila no ambiente atual (os que "Emitir todos" envia).
export function contarNaFila(linhas, ambienteAtual) {
  if (!ambienteAtual) return 0;
  return (linhas ?? []).filter((l) => l.status === "fila" && (l.sandbox ? "sandbox" : "producao") === ambienteAtual).length;
}

// ---------------------------------------------------------------- pendências

// Para onde ir corrigir o cadastro, a partir do motivo que a validação local devolveu
// (validacao.js e situacaoDosPagamentos). Os motivos sem correção no cadastro (valor, data, prazo)
// ficam sem link.
export function linkDaPendencia({ motivo, pacienteId }) {
  const texto = String(motivo ?? "");
  const paciente = Number.isSafeInteger(Number(pacienteId)) && Number(pacienteId) > 0 ? Number(pacienteId) : null;

  if (/^CPF do emissor/i.test(texto)) return { href: "/configuracoes/conta", rotulo: "Corrigir em Meus Dados" };
  if (!paciente) return null;
  if (/^CPF do beneficiário/i.test(texto)) {
    return { href: `/pacientes/${paciente}/editar`, rotulo: "Corrigir o cadastro do paciente" };
  }
  if (/^CPF do pagador/i.test(texto) || /^O profissional não pode ser o pagador/i.test(texto)) {
    return { href: `/pacientes/${paciente}`, rotulo: "Abrir o paciente e corrigir o responsável financeiro" };
  }
  return null;
}

/**
 * Pendência (de situacaoDosPagamentos) pronta para a tela.
 * @returns {{ chave: string, titulo: string, detalhe: string|null, motivo: string, link: object|null }}
 */
export function pendenciaParaTela(p) {
  const semPagamento = p.recebimentoId == null && p.pacienteId == null;
  const partes = [];
  if (p.pagadorNome) partes.push(`Pagador: ${p.pagadorNome}`);
  if (p.valor != null) partes.push(formatarMoeda(p.valor));
  const data = dataBRDeDia(p.dataPagamento);
  if (data) partes.push(`pago em ${data}`);

  return {
    chave: semPagamento ? "emissor" : `${p.recebimentoId}:${p.pacienteId}`,
    titulo: semPagamento ? "Cadastro do emissor" : p.pacienteNome || "Paciente sem nome",
    detalhe: partes.length > 0 ? partes.join(" · ") : null,
    motivo: String(p.motivo ?? "Pagamento recusado na validação."),
    link: linkDaPendencia(p),
  };
}

// ---------------------------------------------------------------- consumo

function itemDoMes(item) {
  const { mes, processamentos = 0, valorCentavos = 0, emissoes = 0, cancelamentos = 0, falhas = 0 } = item ?? {};
  return {
    mes,
    rotulo: rotuloDoMes(mes),
    processamentos,
    valor: formatarMoeda(valorCentavos / 100),
    // "2 emissões · 1 cancelamento" (os que deram certo); os com erro vão à parte, em `falhas`.
    composicao: `${plural(emissoes, "emissão", "emissões")} · ${plural(cancelamentos, "cancelamento", "cancelamentos")}`,
    falhas,
  };
}

/**
 * Cartão do mês atual (os que falharam à parte) e lista dos meses anteriores. `meses` vem de
 * consumoPorMes, que só conta produção: recibo de sandbox nunca entra aqui.
 * @param {object[]} meses itens de consumoDosMeses
 * @param {string} mesAtual "YYYY-MM" em Brasília
 */
export function montarConsumo(meses, mesAtual) {
  const lista = Array.isArray(meses) ? meses : [];
  const atual = lista.find((m) => m.mes === mesAtual) ?? { mes: mesAtual };
  const anteriores = lista
    .filter((m) => m.mes !== mesAtual)
    .sort((a, b) => (a.mes < b.mes ? 1 : -1));
  return { atual: itemDoMes(atual), anteriores: anteriores.map(itemDoMes) };
}
