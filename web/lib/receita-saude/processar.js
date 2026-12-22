// Criação e envio dos recibos do Receita Saúde de UM profissional (só servidor).
//
// É o único ponto que junta as duas etapas: o gatilho do app (depois de registrar um recebimento),
// a ação "Emitir" da tela e a varredura horária chamam esta função. Nunca lança: qualquer falha vira
// log e o resultado traz só o que deu certo até ali.
//
// Regras (R18):
//   - CRIAR recibos exige modo "rebots", emissor ativo no ambiente (sem bloqueio) e emissão
//     automática ligada OU `opcoes.forcar` (o "Emitir todos" da tela).
//   - ENVIAR os recibos que já estão em `fila` (inclusive os devolvidos à fila por falha passageira)
//     exige só modo "rebots" e emissor ativo: desligar a emissão automática não deixa recibo
//     parado.
//
// Imports relativos, para rodar sob `node --test` sem o alias "@/".

import { criarRecibosElegiveis, enviarRecibo } from "./emissao.js";
import { emissorAtivoNoAmbiente } from "./emissor.js";
import { hojeISO } from "../periodo-agenda.js";

// Quantos recibos em fila uma chamada envia, no máximo. O resto sai na varredura seguinte.
export const LIMITE_ENVIOS_POR_CHAMADA = 25;

/**
 * @param {object} admin cliente do Supabase com chave de serviço
 * @param {string} owner id do profissional
 * @param {{ cliente: object, listarLinhas: Function, hoje?: string, ambiente: string, log?: Pick<Console, "error"> }} deps
 *   `listarLinhas` já vem presa ao profissional: `({ dataInicio, dataFim }) => Promise<Linha[]>`.
 * @param {{ forcar?: boolean, limite?: number }} [opcoes] `forcar`: cria mesmo com a emissão
 *   automática desligada; `limite`: máximo de envios nesta chamada.
 * @returns {Promise<{ criados: number, enviados: number }>}
 */
export async function processarProfissional(admin, owner, deps, opcoes = {}) {
  const log = deps?.log ?? console;
  let criados = 0;
  let enviados = 0;

  try {
    const { data: emissor, error } = await admin.from("ReceitaSaudeEmissor").select("*").eq("owner", owner).maybeSingle();
    if (error) throw new Error(error.message);
    if (!emissor || emissor.modo !== "rebots" || !emissorAtivoNoAmbiente(emissor, deps.ambiente)) {
      return { criados, enviados };
    }

    if (emissor.emissao_automatica === true || opcoes.forcar === true) {
      try {
        const resultado = await criarRecibosElegiveis(admin, owner, {
          hoje: deps.hoje ?? hojeISO(),
          ambiente: deps.ambiente,
          listarLinhas: deps.listarLinhas,
          emissor,
        });
        criados = resultado.criados.length;
      } catch (erro) {
        // A falha da criação não impede enviar o que já estava em fila.
        log.error(`[receita-saude/processar] profissional ${owner}: falha ao criar recibos: ${erro?.message ?? erro}`);
      }
    }

    const limite = Number.isInteger(opcoes.limite) && opcoes.limite > 0 ? opcoes.limite : LIMITE_ENVIOS_POR_CHAMADA;
    const { data: fila, error: erroFila } = await admin
      .from("ReciboReceitaSaude")
      .select("id")
      .eq("owner", owner)
      .eq("status", "fila")
      // Recibo de outro ambiente não pode ser enviado por este emissor: ocuparia o lote à toa.
      .eq("ambiente", deps.ambiente)
      .order("id", { ascending: true })
      .limit(limite);
    if (erroFila) throw new Error(erroFila.message);

    for (const { id } of fila ?? []) {
      const resultado = await enviarRecibo(admin, deps.cliente, id);
      if (resultado === "enviado") enviados += 1;
      // Falha passageira (Rebots fora do ar, token): não insiste nos demais, a varredura repete.
      else if (resultado === "adiado") break;
    }
  } catch (erro) {
    log.error(`[receita-saude/processar] profissional ${owner}: ${erro?.message ?? erro}`);
  }

  return { criados, enviados };
}
