// Callback da Rebots (só servidor): resultado assíncrono de uma emissão ou de um cancelamento.
//
// A Rebots repete o callback por até 48 h até receber HTTP 200 e depois apaga os dados.
// Por isso: callback que nunca poderá ser processado (recibo desconhecido, emissor ou
// ambiente que não conferem, fora de ordem) responde 200 ("ignorado"/"duplicado") e só
// falha passageira (PDF que não baixou, erro de banco) responde 500, para a Rebots repetir.
//
// Idempotência e retentativa: a ordem dos passos é fixa e a transição de estado é o ÚLTIMO
// passo. Se algo cai no meio, o callback repetido refaz o que faltou: o lançamento de consumo
// (único por recibo+ação+tentativa) trata 23505 como "já gravado, continuar", e os efeitos
// colaterais (carnê-leão, bloqueio do emissor) são idempotentes.
//
// Imports relativos, para rodar sob `node --test` sem o alias "@/".

import { createHash, timingSafeEqual } from "node:crypto";
import { PDF_TAMANHO_MAXIMO_BYTES, PDF_TIMEOUT_MS } from "./constantes.js";
import { interpretarStatusMessage } from "./erros.js";

const RECIBOS = "ReciboReceitaSaude";
const EMISSORES = "ReceitaSaudeEmissor";
const PROCESSAMENTOS = "ReceitaSaudeProcessamento";
const LINHAS_DE_PAGAMENTO = "RecebimentoSessao";

// Estados dos quais cada ação pode ser aplicada. Depois de um `temporario` síncrono o
// recibo volta para `fila` mesmo que a Rebots já tenha recebido o pedido: o callback de
// emissão vale nos dois estados.
const ORIGENS = { issue: ["processando", "fila"], cancel: ["cancelando"] };

// ------------------------------------------------------------------ autenticação

function digestSha256(texto) {
  return createHash("sha256").update(String(texto), "utf8").digest();
}

// Compara em tempo constante (sobre digests de tamanho fixo) com cada candidato. Segredo
// ausente ou vazio nunca casa.
function casaComSegredo(candidatos, segredo) {
  if (typeof segredo !== "string" || segredo.trim() === "") return false;
  const esperado = digestSha256(segredo.trim());
  let casou = false;
  for (const candidato of candidatos) {
    if (timingSafeEqual(digestSha256(candidato), esperado)) casou = true;
  }
  return casou;
}

/**
 * Descobre de qual ambiente é o token que a Rebots mandou no cabeçalho `Authorization`
 * (o token puro ou `Bearer <token>`). `null` = não autenticado.
 * Os dois segredos iguais é configuração ambígua: não casa com nenhum ambiente.
 * @param {string|null|undefined} headerAuthorization
 * @param {Record<string, string|undefined>} [env]
 * @returns {"sandbox"|"producao"|null}
 */
export function identificarAmbienteDoToken(headerAuthorization, env = process.env) {
  if (typeof headerAuthorization !== "string") return null;
  const bruto = headerAuthorization.trim();
  if (bruto === "") return null;

  const candidatos = [bruto];
  const comPrefixo = /^Bearer\s+(.+)$/i.exec(bruto);
  if (comPrefixo) candidatos.push(comPrefixo[1].trim());

  const sandbox = casaComSegredo(candidatos, env?.REBOTS_CALLBACK_TOKEN_SANDBOX);
  const producao = casaComSegredo(candidatos, env?.REBOTS_CALLBACK_TOKEN_PRODUCAO);
  if (sandbox === producao) return null;
  return sandbox ? "sandbox" : "producao";
}

// ------------------------------------------------------------------ download do PDF
//
// A URL do PDF (`file_url`) vem do corpo de uma requisição autenticada só pelo token do
// callback, e o servidor a busca. Por isso o download é endurecido contra SSRF e abuso de
// recurso: só https para nome de host público (nunca IP literal nem nome interno), sem
// credenciais nem porta fora do padrão, sem seguir redirecionamento, com timeout, teto de
// tamanho (conferido também enquanto lê, sem confiar no Content-Length) e só aceita o que
// começa com os bytes de um PDF. Resolução de DNS para IP interno (rebinding) não é
// tratada aqui: exigiria um resolvedor próprio.

const ASSINATURA_PDF = "%PDF-";
const SUFIXOS_INTERNOS = [".localhost", ".local", ".internal", ".lan"];

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

// 0/8, 10/8, 100.64/10 (CGNAT), 127/8, 169.254/16 (link-local e metadata de nuvem),
// 172.16/12 e 192.168/16.
function ipv4Reservado([a, b]) {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

// IPv6 em 8 grupos de 16 bits (aceita "::", colchetes e IPv4 embutido no fim), ou null.
function gruposIpv6(texto) {
  let t = texto.replace(/^\[|\]$/g, "").toLowerCase();
  const zona = t.indexOf("%");
  if (zona >= 0) t = t.slice(0, zona);
  const embutido = /^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(t);
  if (embutido) {
    const o = embutido[2].split(".").map(Number);
    if (o.some((n) => n > 255)) return null;
    t = `${embutido[1]}${((o[0] << 8) | o[1]).toString(16)}:${((o[2] << 8) | o[3]).toString(16)}`;
  }
  const partes = t.split("::");
  if (partes.length > 2) return null;
  const cabeca = partes[0] === "" ? [] : partes[0].split(":");
  const cauda = partes.length === 2 && partes[1] !== "" ? partes[1].split(":") : [];
  let todos;
  if (partes.length === 1) {
    if (cabeca.length !== 8) return null;
    todos = cabeca;
  } else {
    if (cabeca.length + cauda.length > 7) return null;
    todos = [...cabeca, ...Array(8 - cabeca.length - cauda.length).fill("0"), ...cauda];
  }
  const grupos = todos.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : Number.NaN));
  return grupos.some(Number.isNaN) ? null : grupos;
}

function ipv6Reservado(grupos) {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = grupos;
  const zerosAte4 = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;
  const v4Embutido = () => ipv4Reservado([g6 >> 8, g6 & 0xff]);
  if (zerosAte4 && g5 === 0 && g6 === 0 && (g7 === 0 || g7 === 1)) return true; // :: e ::1
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 (endereços locais únicos)
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 (link-local)
  if (zerosAte4 && (g5 === 0xffff || g5 === 0)) return v4Embutido(); // ::ffff:a.b.c.d e ::a.b.c.d
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return v4Embutido(); // NAT64
  return false;
}

/**
 * `true` se `host` é um IP (IPv4 pontuado ou IPv6, com ou sem colchetes) privado, de
 * loopback, link-local, CGNAT, de metadata de nuvem ou "não especificado". Nome de host
 * (ou texto que não é IP) devolve `false`.
 * @param {string} host
 * @returns {boolean}
 */
export function ipPrivadoOuReservado(host) {
  const texto = String(host ?? "").trim();
  const v4 = IPV4.exec(texto);
  if (v4) return ipv4Reservado(v4.slice(1).map(Number));
  if (texto.includes(":")) {
    const grupos = gruposIpv6(texto);
    return grupos !== null && ipv6Reservado(grupos);
  }
  return false;
}

/**
 * Confere se a URL do PDF pode ser baixada. O motivo da recusa nunca traz a URL (ela pode
 * carregar uma assinatura que expira), no máximo o host.
 * @param {unknown} url
 * @returns {{ ok: true, motivo: null, url: string, host: string } | { ok: false, motivo: string, host: string|null }}
 */
export function validarUrlDoPdf(url) {
  const recusar = (motivo, host = null) => ({ ok: false, motivo, host });
  if (typeof url !== "string" || url.trim() === "") return recusar("URL do PDF ausente ou inválida.");

  let destino;
  try {
    destino = new URL(url.trim());
  } catch {
    return recusar("URL do PDF inválida.");
  }
  // `new URL` já normaliza as formas decimal, hexadecimal e octal de IPv4 para a pontuada.
  const host = destino.hostname.toLowerCase().replace(/\.$/, "");
  const recusarHost = (motivo) => recusar(motivo, host || null);

  if (destino.protocol !== "https:") return recusarHost("só URLs https são aceitas.");
  if (destino.username !== "" || destino.password !== "") return recusarHost("URL com credenciais não é aceita.");
  if (destino.port !== "") return recusarHost("porta diferente da padrão do https não é aceita.");

  if (host.startsWith("[")) return recusarHost("o host é um endereço IP (só nomes de host são aceitos).");
  if (IPV4.test(host)) {
    return recusarHost(
      ipPrivadoOuReservado(host)
        ? "o host é um endereço IP privado ou reservado."
        : "o host é um endereço IP (só nomes de host são aceitos).",
    );
  }
  if (host === "localhost" || SUFIXOS_INTERNOS.some((sufixo) => host.endsWith(sufixo))) {
    return recusarHost("host interno não é aceito.");
  }
  if (!host.includes(".")) return recusarHost("host sem domínio (nome interno) não é aceito.");

  return { ok: true, motivo: null, url: destino.href, host };
}

// Mensagem de erro sem URLs: uma URL assinada que aparecesse nela iria parar nos logs.
const semUrl = (texto) => String(texto ?? "").replace(/https?:\/\/[^\s"'<>)]+/gi, "[url omitida]");

async function descartarCorpo(resposta) {
  try {
    await resposta.body?.cancel();
  } catch {
    // o corpo já estava fechado ou com erro: nada a liberar
  }
}

const ehPdf = (bytes) => bytes.length >= ASSINATURA_PDF.length && bytes.subarray(0, ASSINATURA_PDF.length).toString("latin1") === ASSINATURA_PDF;

// Lê o corpo contando os bytes: passou do teto, corta o download. Confere a assinatura do
// PDF assim que chegam os primeiros bytes, para não baixar um arquivo que não é PDF.
async function lerCorpoLimitado(resposta, maximo, recusar) {
  if (!resposta.body) {
    const tudo = Buffer.from(await resposta.arrayBuffer());
    if (tudo.length > maximo) throw recusar(`arquivo maior que o limite de ${maximo} bytes.`);
    return tudo;
  }
  const leitor = resposta.body.getReader();
  const pedacos = [];
  let total = 0;
  let assinaturaConferida = false;
  try {
    for (;;) {
      const { done, value } = await leitor.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximo) throw recusar(`arquivo maior que o limite de ${maximo} bytes.`);
      pedacos.push(value);
      if (!assinaturaConferida && total >= ASSINATURA_PDF.length) {
        assinaturaConferida = true;
        if (!ehPdf(Buffer.concat(pedacos))) throw recusar("o arquivo baixado não é um PDF.");
      }
    }
  } catch (erro) {
    await leitor.cancel().catch(() => {});
    throw erro;
  }
  return Buffer.concat(pedacos);
}

/**
 * Baixa o PDF do recibo e o devolve em base64. Lança se a URL não passar por
 * `validarUrlDoPdf`, se a resposta não for 2xx (redirecionamento inclusive: não é seguido),
 * se passar do tamanho máximo ou se o conteúdo não começar com `%PDF-` (uma página de erro
 * não pode virar PDF). As mensagens citam só o host, nunca a URL inteira.
 * @param {string} url
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number, tamanhoMaximo?: number }} [opcoes]
 * @returns {Promise<string>}
 */
export async function baixarPdfDaRebots(
  url,
  { fetchImpl = fetch, timeoutMs = PDF_TIMEOUT_MS, tamanhoMaximo = PDF_TAMANHO_MAXIMO_BYTES } = {},
) {
  const validacao = validarUrlDoPdf(url);
  if (!validacao.ok) {
    throw new Error(
      validacao.host ? `URL do PDF recusada (host ${validacao.host}): ${validacao.motivo}` : `URL do PDF recusada: ${validacao.motivo}`,
    );
  }
  const { host } = validacao;
  const recusar = (motivo) => new Error(`Download do PDF recusado (host ${host}): ${motivo}`);

  let resposta;
  try {
    resposta = await fetchImpl(validacao.url, { redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
  } catch (erro) {
    const detalhe = [erro?.message, erro?.cause?.message ?? erro?.cause?.code].filter(Boolean).join(": ");
    throw new Error(`Download do PDF falhou (host ${host}): ${semUrl(detalhe) || "erro de rede"}`);
  }

  if (!resposta.ok) {
    await descartarCorpo(resposta);
    throw new Error(`Download do PDF falhou (host ${host}): HTTP ${resposta.status}.`);
  }
  const declarado = Number(resposta.headers.get("content-length"));
  if (Number.isFinite(declarado) && declarado > tamanhoMaximo) {
    await descartarCorpo(resposta);
    throw recusar(`arquivo maior que o limite de ${tamanhoMaximo} bytes.`);
  }

  const bytes = await lerCorpoLimitado(resposta, tamanhoMaximo, recusar);
  if (!ehPdf(bytes)) throw recusar("o arquivo baixado não é um PDF.");
  return bytes.toString("base64");
}

// ------------------------------------------------------------------ processamento

const resposta = (status, resultado, extra = {}) => ({ status, resultado, ...extra });

// `receipt_id` vem como texto ("123"), mas um inteiro JSON também é aceito.
function lerReceiptId(valor) {
  let numero = Number.NaN;
  if (typeof valor === "number") numero = valor;
  else if (typeof valor === "string" && /^\d+$/.test(valor.trim())) numero = Number(valor.trim());
  return Number.isSafeInteger(numero) && numero > 0 ? numero : null;
}

// Texto de `ultimo_erro` quando um cancelamento falha. Os códigos ISSUE_ERROR_NN falam de
// emissão; só o 60 (prazo de cancelamento) e os de emissor/plataforma servem ao cancelamento.
function mensagemDeFalhaDeCancelamento(statusMessage, interpretado) {
  if (interpretado.codigo === "60" || interpretado.escopo !== "recibo") return interpretado.mensagem;
  const texto = typeof statusMessage === "string" ? statusMessage.trim() : "";
  return texto
    ? `Não foi possível cancelar o recibo. Resposta do serviço de emissão: ${texto}`
    : "Não foi possível cancelar o recibo. O serviço de emissão não informou o motivo.";
}

// Campos gravados na transição de estado (e o estado alvo, para reconhecer a repetição).
function montarTransicao({ acao, sucesso, dados, pdf, interpretado, agoraIso }) {
  if (acao === "issue" && sucesso) {
    return {
      alvo: "emitido",
      campos: {
        status: "emitido",
        chave: dados.key ?? null,
        pdf_base64: pdf,
        emitido_em: agoraIso,
        erro_codigo: null,
        erro_mensagem: null,
        erro_reenviavel: false,
      },
    };
  }
  if (acao === "issue") {
    return {
      alvo: "erro",
      campos: {
        status: "erro",
        erro_codigo: interpretado.codigo,
        erro_mensagem: interpretado.mensagem,
        erro_reenviavel: interpretado.reenviavel,
      },
    };
  }
  if (sucesso) {
    // ultimo_erro: uma falha de cancelamento anterior não vale mais para um recibo cancelado.
    return { alvo: "cancelado", campos: { status: "cancelado", cancelado_em: agoraIso, ultimo_erro: null } };
  }
  return {
    alvo: "emitido",
    campos: {
      status: "emitido",
      ultimo_erro: mensagemDeFalhaDeCancelamento(dados.status_message, interpretado),
      motivo_cancelamento: null,
    },
  };
}

/**
 * Aplica um callback da Rebots. Nunca lança por causa do banco: erro de banco vira
 * `{ status: 500, resultado: "falhou" }` (a Rebots repete o callback).
 *
 * @param {object} supabase cliente com chave de serviço
 * @param {{ data?: object }} payload corpo do callback (v2.1): `{ data: { receipt_id, issuer_code,
 *   success, key, file_url, status_message, original_action, test } }`
 * @param {{ ambiente: "sandbox"|"producao", baixarPdf: (url: string) => Promise<string>,
 *   agora?: Date, log?: Pick<Console, "warn"|"error"> }} opcoes `ambiente` é o do token
 * @returns {Promise<{ status: 200|500, resultado: "aplicado"|"duplicado"|"ignorado"|"falhou",
 *   reciboId?: number, acao?: "issue"|"cancel", sucesso?: boolean }>}
 */
export async function tratarCallback(supabase, payload, { ambiente, baixarPdf, agora = new Date(), log = console } = {}) {
  const dados = payload?.data;
  const ignorar = (motivo, extra) => {
    log.warn(`[receita-saude/callback] ignorado: ${motivo}`);
    return resposta(200, "ignorado", extra);
  };

  if (!dados || typeof dados !== "object") return ignorar("corpo sem data");
  const acao = dados.original_action;
  if (acao !== "issue" && acao !== "cancel") return ignorar("original_action desconhecida");
  if (typeof dados.success !== "boolean") return ignorar("success ausente ou inválido");
  const sucesso = dados.success;
  const reciboId = lerReceiptId(dados.receipt_id);
  if (reciboId === null) return ignorar("receipt_id inválido");

  const contexto = { reciboId, acao, sucesso };
  const falhou = (etapa, erro) => {
    log.error(`[receita-saude/callback] recibo ${reciboId}: ${etapa}: ${erro?.message ?? erro}`);
    return resposta(500, "falhou", contexto);
  };

  // (1) Recibo, emissor e ambiente: o que não confere nunca vai conferir numa repetição.
  const { data: recibo, error: erroRecibo } = await supabase
    .from(RECIBOS)
    .select("id, owner, ambiente, status, tentativas_envio, tentativas_cancelamento")
    .eq("id", reciboId)
    .maybeSingle();
  if (erroRecibo) return falhou("leitura do recibo", erroRecibo);
  if (!recibo) return ignorar(`recibo ${reciboId} desconhecido`);
  if (recibo.ambiente !== ambiente) return ignorar(`recibo ${reciboId} é de outro ambiente`);

  const { data: emissor, error: erroEmissor } = await supabase
    .from(EMISSORES)
    .select("owner, issuer_code")
    .eq("owner", recibo.owner)
    .maybeSingle();
  if (erroEmissor) return falhou("leitura do emissor", erroEmissor);
  if (!emissor?.issuer_code || emissor.issuer_code !== dados.issuer_code) {
    return ignorar(`issuer_code não confere com o emissor do recibo ${reciboId}`);
  }

  // (2) Pré-condição da ação.
  const origens = ORIGENS[acao];
  if (!origens.includes(recibo.status)) {
    if (acao === "issue" || recibo.status === "cancelado") return resposta(200, "duplicado", contexto);
    // Cancelamento de um recibo que não está cancelando: chegou fora de ordem. Não consome nada.
    log.warn(`[receita-saude/callback] recibo ${reciboId}: cancelamento fora de ordem (status ${recibo.status})`);
    return resposta(200, "ignorado", contexto);
  }

  // (3) Emissão com sucesso: baixa o PDF ANTES de gravar qualquer coisa.
  let pdf = null;
  if (acao === "issue" && sucesso) {
    const url = typeof dados.file_url === "string" ? dados.file_url.trim() : "";
    if (!url) return falhou("file_url ausente", "o callback de sucesso não trouxe o arquivo");
    try {
      pdf = await baixarPdf(url);
    } catch (erro) {
      return falhou("download do PDF", erro);
    }
    if (typeof pdf !== "string" || pdf === "") return falhou("download do PDF", "arquivo vazio");
  }

  const interpretado = sucesso ? null : interpretarStatusMessage(dados.status_message);
  const agoraIso = agora.toISOString();

  // (4) Lançamento de consumo. 23505 = já gravado por uma tentativa anterior deste callback.
  const { error: erroLancamento } = await supabase.from(PROCESSAMENTOS).insert({
    owner: recibo.owner,
    recibo: recibo.id,
    acao,
    tentativa: Number((acao === "issue" ? recibo.tentativas_envio : recibo.tentativas_cancelamento) ?? 0),
    sucesso,
    ambiente: recibo.ambiente,
    ocorrido_em: agoraIso,
  });
  if (erroLancamento && erroLancamento.code !== "23505") return falhou("lançamento de consumo", erroLancamento);

  // (5) Efeitos colaterais idempotentes, antes da transição (que é sempre o último passo).
  if (acao === "issue" && sucesso && recibo.ambiente === "producao") {
    const { error } = await supabase
      .from(LINHAS_DE_PAGAMENTO)
      .update({ carne_leao_gerado_em: agoraIso })
      .eq("recibo_receita_saude", recibo.id)
      .is("carne_leao_gerado_em", null);
    if (error) return falhou("marcação do carnê-leão", error);
  }
  if (acao === "issue" && !sucesso && interpretado.escopo === "emissor") {
    const { error } = await supabase
      .from(EMISSORES)
      .update({
        bloqueio_codigo: interpretado.codigo,
        bloqueio_mensagem: interpretado.mensagem,
        bloqueio_em: agoraIso,
        updated_at: agoraIso,
      })
      .eq("owner", recibo.owner);
    if (error) return falhou("bloqueio do emissor", error);
  }

  // (6) Transição de estado: um único UPDATE condicional nos estados de origem.
  const { alvo, campos } = montarTransicao({ acao, sucesso, dados, pdf, interpretado, agoraIso });
  const { data: alteradas, error: erroTransicao } = await supabase
    .from(RECIBOS)
    .update({ ...campos, updated_at: agoraIso })
    .eq("id", recibo.id)
    .in("status", origens)
    .select("id");
  if (erroTransicao) return falhou("transição de estado", erroTransicao);
  if ((alteradas?.length ?? 0) > 0) return resposta(200, "aplicado", contexto);

  // Ninguém casou: outro callback (ou outra ação) mudou o recibo entre a leitura e a transição.
  const { data: atual, error: erroRelida } = await supabase.from(RECIBOS).select("status").eq("id", recibo.id).maybeSingle();
  if (erroRelida) return falhou("releitura do recibo", erroRelida);
  if (atual?.status === alvo) return resposta(200, "duplicado", contexto);
  log.warn(`[receita-saude/callback] recibo ${reciboId}: mudou durante o processamento (status ${atual?.status ?? "inexistente"})`);
  return resposta(200, "ignorado", contexto);
}
