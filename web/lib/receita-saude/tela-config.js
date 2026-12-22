// Estado da tela /configuracoes/receita-saude: o que mostrar, decidido aqui (puro, testado) e não
// dentro do JSX. O resultado é só dado simples (booleanos, textos, datas já em dd/mm/aaaa) e vai
// do servidor para os componentes do navegador: não leva CPF, CRP, tokens nem nada da Rebots.
// Imports relativos, para rodar sob `node --test` sem o alias "@/".

import { formatarDataBR } from "../carne-leao-txt.js";
import { ambienteDaApi } from "./ambiente.js";
import { dataBrasilia } from "./consumo.js";
import { TERMO_VERSAO } from "./constantes.js";
import { checklistDoEmissor } from "./emissor.js";

// Ambiente da API ("sandbox" | "producao") ou null quando REBOTS_API_URL falta ou é inválida: a tela
// continua abrindo (sem poder ativar) em vez de quebrar.
export function ambienteOuNull(baseUrl) {
  try {
    return ambienteDaApi(baseUrl);
  } catch {
    return null;
  }
}

// Instante ISO -> "dd/mm/aaaa" no dia de Brasília; vazio ou inválido -> null.
function dataBR(iso) {
  if (!iso) return null;
  try {
    return formatarDataBR(dataBrasilia(iso));
  } catch {
    return null;
  }
}

/**
 * @param {{ temCarneLeao?: boolean, emissor?: object|null, usuario?: { cpf?: string|null, crp?: string|null }|null,
 *   ambienteApi?: string|null }} entrada
 * @returns {object} `tela` diz o que desenhar:
 *   - "plano":      plano sem Carnê-Leão (só o aviso de recurso pago);
 *   - "liberacao":  falta a liberação do administrador (só o pedido de liberação);
 *   - "configuracao": a tela completa (modo, checklist, termo, ativação).
 *   Nas duas primeiras, `saida` diz o que ainda precisa poder ser desligado (modo Emissão automática
 *   ou emissor ativado): um plano rebaixado ou uma liberação retirada não prendem o profissional.
 */
export function estadoDaTela({ temCarneLeao, emissor, usuario, ambienteApi } = {}) {
  const saida = {
    modoRebots: emissor?.modo === "rebots",
    emissorAtivado: Boolean(emissor?.emissor_ativo_em),
  };
  if (!temCarneLeao) return { tela: "plano", saida };
  if (emissor?.liberado !== true) return { tela: "liberacao", saida };

  const ambiente = ambienteApi ?? null;
  const modo = emissor.modo === "rebots" ? "rebots" : "exportacao";
  const checklist = checklistDoEmissor({ emissor, usuario, ambienteApi: ambiente });
  const bloqueado = Boolean(emissor.bloqueio_codigo);
  const situacao = bloqueado ? "bloqueado" : checklist.ativo ? "ativo" : "inativo";
  const configurado = ambiente !== null;

  return {
    tela: "configuracao",
    modo,
    configurado,
    sandbox: ambiente === "sandbox",
    itens: checklist.itens,
    cumpridos: checklist.itens.filter((i) => i.ok).length,
    total: checklist.itens.length,
    completo: checklist.completo,
    // Declarações do profissional: quando foram gravadas (a ação nunca as apaga).
    procuracaoEm: dataBR(emissor.procuracao_declarada_em),
    duasEtapasEm: dataBR(emissor.duas_etapas_conferida_em),
    // Termo: aceito na versão atual; ou aceito numa versão antiga (pede novo aceite).
    termoAceito: checklist.itens.some((i) => i.chave === "termo" && i.ok),
    termoDesatualizado: Boolean(emissor.aceite_em) && emissor.aceite_versao !== TERMO_VERSAO,
    aceiteEm: dataBR(emissor.aceite_em),
    // Emissor: "ativo" (pronto para emitir neste ambiente), "bloqueado" (a Receita recusou por um
    // motivo do profissional) ou "inativo".
    situacao,
    ativoDesde: dataBR(emissor.emissor_ativo_em),
    ativadoEmOutroAmbiente: Boolean(emissor.emissor_ativo_em) && configurado && emissor.emissor_ambiente !== ambiente,
    temEmissorAtivado: Boolean(emissor.emissor_ativo_em),
    bloqueio: bloqueado
      ? {
          // Texto já em português e com a ação corretiva (erros.js); nunca o payload cru da Rebots.
          mensagem: emissor.bloqueio_mensagem || "A Receita recusou a emissão por um problema no seu cadastro.",
          desde: dataBR(emissor.bloqueio_em),
        }
      : null,
    // Ativar (ou reativar, se bloqueado) só com o checklist inteiro, no modo Emissão automática e
    // com a integração configurada neste ambiente. A ação do servidor confere tudo de novo.
    podeAtivar: modo === "rebots" && checklist.completo && configurado && situacao !== "ativo",
    // Chave "emitir automaticamente": só depois de o emissor existir neste ambiente.
    emissaoAutomatica: emissor.emissao_automatica === true,
    mostrarChave: modo === "rebots" && situacao !== "inativo",
  };
}
