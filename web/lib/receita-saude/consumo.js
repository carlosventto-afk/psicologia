// Consumo mensal da emissão automática de recibos (Receita Saúde via Rebots).
// O mês é o de Brasília: o servidor roda em UTC, então um callback das 23h50 de
// 31/01 em Brasília já chega como 1º de fevereiro pelo relógio dele.

import { hojeISO } from "../periodo-agenda.js";
import { PRECO_PROCESSAMENTO_CENTAVOS } from "./constantes.js";

// Dia em Brasília ("YYYY-MM-DD") de um instante ISO. Reaproveita a conversão de
// hojeISO (America/Sao_Paulo), que aceita qualquer instante. Instante inválido
// lança RangeError, em vez de cair no dia errado.
export function dataBrasilia(iso) {
  return hojeISO(new Date(iso));
}

// Mês em Brasília ("YYYY-MM") de um instante ISO.
export function mesBrasilia(iso) {
  return dataBrasilia(iso).slice(0, 7);
}

// Conta os processamentos do mês (formato "YYYY-MM", em Brasília), só de produção.
// Callback com erro (sucesso: false), de emissão ou de cancelamento, conta em
// `falhas` e entra nos processamentos até a Rebots dizer que não cobra.
export function resumirConsumo(lancamentos, mes) {
  let emissoes = 0;
  let cancelamentos = 0;
  let falhas = 0;

  for (const l of lancamentos) {
    if (l.ambiente !== "producao") continue;
    if (mesBrasilia(l.ocorrido_em) !== mes) continue;

    if (!l.sucesso) falhas += 1;
    else if (l.acao === "issue") emissoes += 1;
    else if (l.acao === "cancel") cancelamentos += 1;
  }

  const processamentos = emissoes + cancelamentos + falhas;
  return {
    emissoes,
    cancelamentos,
    falhas,
    processamentos,
    valorCentavos: processamentos * PRECO_PROCESSAMENTO_CENTAVOS,
  };
}

// Um item por mês de Brasília que tem lançamento de PRODUÇÃO, mais `mesAtual` ("YYYY-MM", mesmo
// zerado), do mais novo para o mais antigo. Lançamento de sandbox nunca cria um mês na lista nem
// entra nos totais (resumirConsumo só conta produção): recibo de teste não é cobrado.
export function consumoDosMeses(lancamentos, mesAtual) {
  const meses = new Set([mesAtual]);
  for (const l of lancamentos) {
    if (l.ambiente === "producao") meses.add(mesBrasilia(l.ocorrido_em));
  }
  return [...meses]
    .sort()
    .reverse()
    .map((mes) => ({ mes, ...resumirConsumo(lancamentos, mes) }));
}
