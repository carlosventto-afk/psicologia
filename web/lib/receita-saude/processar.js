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
//   - ACESSO (R25), para criar E para enviar: `emissor.liberado === true` (a chave do administrador) e
//     o plano do profissional com Carnê-Leão. Tirar a liberação ou rebaixar o plano interrompe a
//     emissão automática e a cobrança do uso; as ações manuais já passam pelo mesmo porteiro. O plano
//     vem de `deps.acessoPermitido(owner, emissor)`, injetado pelo chamador (acesso.js tem a versão
//     real, que lê o plano no banco): sem ele, ou se ele lançar ou devolver algo diferente de `true`,
//     nada é criado nem enviado (falha fechada). Entrega e alertas de recibos já emitidos não
//     passam por aqui e seguem normalmente.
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
 * @param {{ cliente: object, listarLinhas: Function, acessoPermitido: (owner: string, emissor: object) => Promise<boolean>,
 *   hoje?: string, ambiente: string, log?: Pick<Console, "error"> }} deps
 *   `listarLinhas` já vem presa ao profissional: `({ dataInicio, dataFim }) => Promise<Linha[]>`.
 *   `acessoPermitido`: o plano do profissional permite o recurso (e o emissor está liberado); só
 *   `true` vale, e a ausência nega.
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
    // R25: sem liberação, ou com plano que não inclui o Carnê-Leão, não se cria nem se envia nada.
    // `liberado` é conferido aqui mesmo (o emissor já foi lido); o plano, pelo predicado injetado.
    if (emissor.liberado !== true) return { criados, enviados };
    if ((await deps.acessoPermitido?.(owner, emissor)) !== true) return { criados, enviados };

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
