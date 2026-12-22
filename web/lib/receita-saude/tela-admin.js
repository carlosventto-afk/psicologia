// Estado da tela /admin/receita-saude (tabela do mês e liberação por profissional), decidido aqui
// (puro, testado) e não dentro do JSX: o mês pedido na URL, os links de mês anterior e próximo,
// as linhas já com texto pronto e os totais do rodapé. O resultado é só dado simples e vai do
// servidor para o componente: sem plano, sem CPF, sem token, sem nada cru da Rebots.
// Imports relativos, para rodar sob `node --test` sem o alias "@/".
//
// Os números são só de produção (tabelaAdminDoMes -> resumirConsumo). O valor é o que se cobra do
// profissional: processamentos x PRECO_PROCESSAMENTO_CENTAVOS. Não há franquia nem "excedente", e o
// pacote da PsiAgente com a Rebots não aparece em lugar nenhum.

import { formatarMoeda } from "../formatar-moeda.js";
import { PRECO_PROCESSAMENTO_CENTAVOS } from "./constantes.js";
import { rotuloDoMes } from "./tela-acompanhamento.js";

export const ROTA_ADMIN = "/admin/receita-saude";

const MES = /^(\d{4})-(0[1-9]|1[0-2])$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Faixa de anos aceita na URL: mês futuro é permitido (a tabela só fica sem consumo), mas um ano
// absurdo digitado à mão não deve virar consulta.
const ANO_MINIMO = 2000;
const ANO_MAXIMO = 2999;

const plural = (n, singular, pluralTexto) => `${n} ${n === 1 ? singular : pluralTexto}`;
const dinheiro = (centavos) => formatarMoeda(centavos / 100);

function anoEMes(mes) {
  const m = typeof mes === "string" ? MES.exec(mes) : null;
  if (!m) return null;
  const ano = Number(m[1]);
  return ano >= ANO_MINIMO && ano <= ANO_MAXIMO ? { ano, mes: Number(m[2]) } : null;
}

// ---------------------------------------------------------------- mês e navegação

/**
 * Mês pedido em `?mes=AAAA-MM`. Qualquer coisa fora do formato (ausente, texto solto, lista
 * quando `mes` se repete na URL, ano fora da faixa) vira o mês atual de Brasília.
 * @param {unknown} valor o que veio da URL
 * @param {string} hoje "YYYY-MM-DD" em Brasília (hojeISO)
 */
export function mesDaBusca(valor, hoje) {
  return anoEMes(valor) ? valor : String(hoje).slice(0, 7);
}

/** Mês vizinho ("YYYY-MM") ou null se o mês é inválido ou o vizinho sai da faixa aceita. */
export function mesVizinho(mes, delta) {
  const base = anoEMes(mes);
  if (!base) return null;
  const total = base.ano * 12 + (base.mes - 1) + delta;
  const ano = Math.floor(total / 12);
  if (ano < ANO_MINIMO || ano > ANO_MAXIMO) return null;
  return `${ano}-${String((total % 12) + 1).padStart(2, "0")}`;
}

const hrefDoMes = (mes) => `${ROTA_ADMIN}?mes=${mes}`;

function destinoDoMes(mes) {
  return mes ? { mes, rotulo: rotuloDoMes(mes), href: hrefDoMes(mes) } : null;
}

/**
 * Cabeçalho do seletor de mês: o mês mostrado, os vizinhos e o atalho para o mês atual.
 * @param {string} mes "YYYY-MM" já validado (mesDaBusca)
 * @param {string} hoje "YYYY-MM-DD" em Brasília
 */
export function navegacaoDoMes(mes, hoje) {
  const mesAtual = String(hoje).slice(0, 7);
  const ehMesAtual = mes === mesAtual;
  return {
    mes,
    rotulo: rotuloDoMes(mes),
    ehMesAtual,
    anterior: destinoDoMes(mesVizinho(mes, -1)),
    proximo: destinoDoMes(mesVizinho(mes, 1)),
    atual: ehMesAtual ? null : { mes: mesAtual, href: hrefDoMes(mesAtual) },
  };
}

// ---------------------------------------------------------------- tabela

const inteiroNaoNegativo = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : 0);

/**
 * Uma linha de tabelaAdminDoMes pronta para a tela: textos em português e o que o botão faz.
 * `liberado` só vale se for exatamente `true`; `proximoLiberado` é o estado que o botão pede (o
 * pedido é sempre explícito, nunca "inverter", para um clique repetido não desfazer o anterior).
 */
export function linhaDaTabela(linha) {
  const liberado = linha?.liberado === true;
  const processamentos = inteiroNaoNegativo(linha?.processamentos);
  return {
    owner: linha?.owner,
    nome: String(linha?.nome ?? "").trim() || "Sem nome",
    modoRotulo: linha?.modo === "rebots" ? "Rebots" : "Exportação",
    liberado,
    estadoRotulo: liberado ? "Liberado" : "Bloqueado",
    botaoRotulo: liberado ? "Bloquear" : "Liberar",
    proximoLiberado: !liberado,
    processamentos,
    valor: dinheiro(processamentos * PRECO_PROCESSAMENTO_CENTAVOS),
  };
}

/**
 * Linhas da tabela e totais do rodapé. Entra só linha com dono (uuid) identificável: sem ele o
 * botão não teria a quem se aplicar.
 * @param {object[]} linhas retorno de tabelaAdminDoMes
 */
export function montarTabela(linhas) {
  const lista = (Array.isArray(linhas) ? linhas : [])
    .filter((l) => typeof l?.owner === "string" && UUID.test(l.owner))
    .map(linhaDaTabela);

  const processamentos = lista.reduce((soma, l) => soma + l.processamentos, 0);
  const liberados = lista.filter((l) => l.liberado).length;

  return {
    vazia: lista.length === 0,
    linhas: lista,
    totais: {
      profissionais: lista.length,
      liberados,
      processamentos,
      valor: dinheiro(processamentos * PRECO_PROCESSAMENTO_CENTAVOS),
      rotuloProfissionais: plural(lista.length, "profissional", "profissionais"),
      rotuloLiberados: plural(liberados, "liberado", "liberados"),
    },
  };
}

// ---------------------------------------------------------------- pedido do botão

/**
 * Lê do formulário do botão Liberar/Bloquear só o dono (uuid) e o estado desejado ("true" ou
 * "false", exatos). Nada mais do formulário é usado, e nada aqui concede poder: quem pode alterar
 * é conferido no servidor, pela sessão, em alterarLiberado.
 * @param {FormData|{get: Function}|null|undefined} formData
 * @returns {{ owner: string, liberado: boolean } | { error: string }}
 */
export function lerPedidoDeLiberacao(formData) {
  const owner = formData?.get?.("owner");
  const alvo = formData?.get?.("liberado");
  if (typeof owner !== "string" || !UUID.test(owner)) return { error: "Profissional inválido." };
  if (alvo !== "true" && alvo !== "false") return { error: "Pedido inválido. Recarregue a página e tente de novo." };
  return { owner, liberado: alvo === "true" };
}
