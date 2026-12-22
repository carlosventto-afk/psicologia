// Varredura horária do Receita Saúde (só servidor), chamada pelo n8n em POST /api/receita-saude/processar.
//
// Passos, cada um isolado dos demais (a falha de um não derruba os outros):
//   (1) cria os recibos dos pagamentos elegíveis que o gatilho do app não pegou (os pagamentos
//       registrados pelo agente do WhatsApp passam por SQL, sem o gatilho) e
//   (2) envia à Rebots os recibos em `fila`. Os dois ficam em processarProfissional (R18): criar
//       exige emissão automática ligada; enviar o que já está em fila, não. Os dois exigem também
//       o acesso (R25: emissor liberado e plano com Carnê-Leão, `deps.acessoPermitido`); sem o
//       acesso nada é criado nem enviado, mas os passos (3) e (4) seguem para o que já foi emitido.
//   (3) reentrega os recibos `emitido` de produção com algum canal realmente pendente, até
//       LIMITE_TENTATIVAS_ENTREGA vezes; cada passada que tentou algum canal conta 1 tentativa.
//   (4) alerta o profissional por e-mail, UMA vez por recibo (alertada_em), de recibo em `erro`,
//       em `processando` há mais de HORAS_PROCESSANDO_PARA_ALERTA e de entrega esgotada; erro de
//       escopo "plataforma" também avisa os administradores (R10).
//
// NUNCA reemite recibo por conta própria: o reenvio de um erro corrigível é ação do profissional.
// Quem reivindica e entrega cada canal é entregarRecibo (entrega.js); aqui só se decide quais
// recibos tentar e quando desistir. Mesmo desenho de web/app/api/notas-fiscais/reprocessar/route.js
// e web/lib/nfse-reprocessar.js.
//
// Imports relativos, para rodar sob `node --test` sem o alias "@/".

import {
  HORAS_PROCESSANDO_PARA_ALERTA,
  LIMITE_TENTATIVAS_ENTREGA,
  MINUTOS_ESPERA_REENTREGA_APOS_EMISSAO,
} from "./constantes.js";
import { emissorAtivoNoAmbiente } from "./emissor.js";
import { entregarRecibo } from "./entrega.js";
import { interpretarStatusMessage } from "./erros.js";
import { processarProfissional } from "./processar.js";
import { formatarMoeda } from "../formatar-moeda.js";
import { escaparHtml } from "../nota-fiscal.js";
import { hojeISO } from "../periodo-agenda.js";

export const LIMITE_POR_CATEGORIA = 25;

const RECIBOS = "ReciboReceitaSaude";
const HORA_MS = 60 * 60 * 1000;
const MINUTO_MS = 60 * 1000;
// Um recibo só é lido do banco por consulta, em páginas: o filtro final é em JS e não pode deixar
// os candidatos de fora só porque os primeiros do lote não servem.
const TAMANHO_PAGINA = 100;
const MAXIMO_DE_PAGINAS = 50;
// Emissores: lidos em páginas por `.range` (o PostgREST corta a resposta no teto de linhas do
// projeto, 1000 por padrão, sem avisar). 100 páginas de TAMANHO_PAGINA cobrem 10 mil profissionais.
const MAXIMO_DE_PAGINAS_EMISSORES = 100;
// Prefixo que entregarRecibo grava em `ultimo_erro` (R17: o campo também guarda falha de
// cancelamento, que não é da entrega).
const PREFIXO_FALHA_ENTREGA = "Falha na entrega (";

const COLUNAS_ENTREGA =
  "id, owner, status, ambiente, tentativas_entrega, pagador_email, pagador_telefone, enviada_email_em, enviada_whatsapp_em, copia_profissional_em, updated_at";
const COLUNAS_ALERTA =
  "id, owner, status, ambiente, pagador_nome, valor, data_pagamento, erro_codigo, erro_mensagem, erro_reenviavel, ultimo_erro, tentativas_entrega, alertada_em, updated_at";

const textoPreenchido = (valor) => String(valor ?? "").trim() !== "";

// ------------------------------------------------------------------ regras puras

// Candidato a nova tentativa de entrega. A decisão fina de canais (opt-in, e-mail do profissional,
// telefone válido, já enviado) é de entregarRecibo; aqui só o filtro amplo: algum canal ainda
// pendente e, no caso do pagador, com o dado para usá-lo.
export function deveTentarEntrega(recibo) {
  if (!recibo || recibo.status !== "emitido" || recibo.ambiente !== "producao") return false;
  if ((recibo.tentativas_entrega ?? 0) >= LIMITE_TENTATIVAS_ENTREGA) return false;
  const emailPendente = !recibo.enviada_email_em && textoPreenchido(recibo.pagador_email);
  const whatsappPendente = !recibo.enviada_whatsapp_em && textoPreenchido(recibo.pagador_telefone);
  const copiaPendente = !recibo.copia_profissional_em;
  return Boolean(emailPendente || whatsappPendente || copiaPendente);
}

export function deveAlertarErro(recibo) {
  return Boolean(recibo) && recibo.status === "erro" && !recibo.alertada_em;
}

// Mais de HORAS_PROCESSANDO_PARA_ALERTA em `processando`, contadas de updated_at (a reivindicação
// do envio grava updated_at e nada mais mexe no recibo até o callback).
export function deveAlertarProcessandoParado(recibo, agora = new Date()) {
  if (!recibo || recibo.status !== "processando" || recibo.alertada_em || !recibo.updated_at) return false;
  const desde = new Date(recibo.updated_at).getTime();
  if (Number.isNaN(desde)) return false;
  return agora.getTime() - desde > HORAS_PROCESSANDO_PARA_ALERTA * HORA_MS;
}

// Esgotou: chegou ao limite de tentativas e sobrou falha de entrega (o `ultimo_erro` de entrega só
// é limpo quando nada mais está pendente). Esgotar em silêncio (nada a enviar) ou um erro de
// cancelamento no mesmo campo não alertam.
export function deveAlertarEntregaEsgotada(recibo) {
  if (!recibo || recibo.status !== "emitido" || recibo.ambiente !== "producao" || recibo.alertada_em) return false;
  if ((recibo.tentativas_entrega ?? 0) < LIMITE_TENTATIVAS_ENTREGA) return false;
  return String(recibo.ultimo_erro ?? "").startsWith(PREFIXO_FALHA_ENTREGA);
}

// resultado = retorno de entregarRecibo ({ email, whatsapp, copia }).
export function entregaEsgotada(novaContagem, resultado) {
  if (novaContagem < LIMITE_TENTATIVAS_ENTREGA) return false;
  return [resultado?.email, resultado?.whatsapp, resultado?.copia].includes("falhou");
}

// Decide o que fazer depois de entregarRecibo.
// - Tentou algum canal (enviado/falhou): conta 1 tentativa; esgotada se chegou ao limite e ainda
//   sobrou canal "falhou".
// - Nenhum canal tentado e algum "adiado" (a entrega não conseguiu ler o recibo no banco): `adiada`.
//   Não encerra, não conta tentativa e não grava nada: a próxima varredura repete. Sem isso, a falha
//   do banco cairia no caso abaixo e fecharia o recibo como se não houvesse o que entregar.
// - Todos "pulado" (nada permitido ou pendente): encerra em silêncio (contagem no limite, sem alerta),
//   mas só se ninguém mexeu no recibo desde a leitura (ver a gravação em executarVarredura): "pulado"
//   também é o que sai quando a entrega imediata do callback reivindicou os canais no meio.
export function decidirPosEntrega(contagemAtual, resultado) {
  const estados = [resultado?.email, resultado?.whatsapp, resultado?.copia];
  const tentou = estados.some((e) => e === "enviado" || e === "falhou");
  if (!tentou && estados.includes("adiado")) {
    return { tentou: false, novaContagem: contagemAtual ?? 0, encerradaEmSilencio: false, esgotada: false, adiada: true };
  }
  if (!tentou) {
    return {
      tentou: false,
      novaContagem: LIMITE_TENTATIVAS_ENTREGA,
      encerradaEmSilencio: true,
      esgotada: false,
      adiada: false,
    };
  }
  const novaContagem = (contagemAtual ?? 0) + 1;
  return {
    tentou: true,
    novaContagem,
    encerradaEmSilencio: false,
    esgotada: entregaEsgotada(novaContagem, resultado),
    adiada: false,
  };
}

// O mapa de erros entende o texto do callback ("ISSUE_ERROR_30"); o recibo guarda só o número em
// erro_codigo. Sem número, tenta a própria mensagem (código desconhecido vira escopo "recibo").
function interpretarErroDoRecibo(recibo) {
  const codigo = String(recibo?.erro_codigo ?? "").trim();
  if (/^\d+$/.test(codigo)) return interpretarStatusMessage(`ISSUE_ERROR_${codigo}`);
  return interpretarStatusMessage(codigo || recibo?.erro_mensagem || "");
}

// ------------------------------------------------------------------ e-mails de alerta

const ASSUNTOS = {
  erro: "Recibo do Receita Saúde não emitido: veja o que fazer",
  parado: `Recibo do Receita Saúde sem resposta há mais de ${HORAS_PROCESSANDO_PARA_ALERTA} horas`,
  entrega: "Recibo do Receita Saúde emitido, mas não entregue ao paciente",
};

// "2026-12-10" (ou ISO completo) vira "10/12/2026"; qualquer outra coisa segue como veio.
function formatarData(valor) {
  const texto = String(valor ?? "").trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/.exec(texto);
  return iso ? `${iso[3]}/${iso[2]}/${iso[1]}` : texto;
}

function detalhesDoRecibo(recibo) {
  const linhas = [];
  if (textoPreenchido(recibo?.pagador_nome)) linhas.push(`Pagador: ${escaparHtml(String(recibo.pagador_nome).trim())}`);
  if (recibo?.valor != null) linhas.push(`Valor: ${escaparHtml(formatarMoeda(recibo.valor))}`);
  if (textoPreenchido(recibo?.data_pagamento)) {
    linhas.push(`Data do pagamento: ${escaparHtml(formatarData(recibo.data_pagamento))}`);
  }
  return linhas.length > 0 ? `<p>${linhas.join("<br>")}</p>` : "";
}

// tipo: "erro" | "parado" | "entrega"
export function montarEmailAlertaRecibo({ tipo, recibo, nomeProfissional }) {
  const subject = ASSUNTOS[tipo];
  if (!subject) throw new Error(`Tipo de alerta desconhecido: ${tipo}`);
  const saudacao = textoPreenchido(nomeProfissional) ? `Olá, ${escaparHtml(String(nomeProfissional).trim())}!` : "Olá!";

  let corpo;
  if (tipo === "erro") {
    const motivo = escaparHtml(recibo?.erro_mensagem ?? "");
    corpo =
      `<p>Um recibo do Receita Saúde não foi emitido.</p>` +
      detalhesDoRecibo(recibo) +
      (motivo ? `<p>Motivo: ${motivo}</p>` : "") +
      (recibo?.erro_reenviavel
        ? `<p>Depois de resolver, reenvie o recibo pela tela Receita Saúde do PsiAgente.</p>`
        : `<p>Corrija o que for necessário e, se ainda for possível, emita o recibo de novo pela tela Receita Saúde do PsiAgente.</p>`);
  } else if (tipo === "parado") {
    corpo =
      `<p>Um recibo do Receita Saúde foi enviado para emissão há mais de ${HORAS_PROCESSANDO_PARA_ALERTA} horas e ainda não recebemos o resultado.</p>` +
      detalhesDoRecibo(recibo) +
      `<p>Antes de emitir de novo, confira no Carnê-Leão Web se o recibo foi emitido, para não duplicar. Se o problema continuar, fale com o suporte da PsiAgente.</p>`;
  } else {
    const ultimoErro = String(recibo?.ultimo_erro ?? "");
    corpo =
      `<p>Um recibo do Receita Saúde foi emitido, mas não conseguimos entregá-lo ao paciente após ${LIMITE_TENTATIVAS_ENTREGA} tentativas.</p>` +
      detalhesDoRecibo(recibo) +
      (ultimoErro.startsWith(PREFIXO_FALHA_ENTREGA) ? `<p>Último erro: ${escaparHtml(ultimoErro)}</p>` : "") +
      `<p>Envie o recibo ao paciente manualmente pela tela Receita Saúde do PsiAgente.</p>`;
  }

  return { subject, html: `<p>${saudacao}</p>${corpo}` };
}

// Aos administradores: um e-mail por código de erro de plataforma, com todos os recibos afetados
// naquela passada (um recibo por e-mail encheria a caixa justo quando algo está fora do ar).
export function montarEmailAlertaAdmin({ codigo, mensagem, itens }) {
  const lista = (itens ?? [])
    .map(({ reciboId, nomeProfissional }) => {
      const nome = textoPreenchido(nomeProfissional) ? ` (${escaparHtml(String(nomeProfissional).trim())})` : "";
      return `<li>Recibo ${escaparHtml(reciboId)}${nome}</li>`;
    })
    .join("");
  return {
    subject: `Receita Saúde: erro da plataforma (ISSUE_ERROR_${escaparHtml(codigo)}) travando emissões`,
    html:
      `<p>Olá!</p>` +
      `<p>A emissão de recibos do Receita Saúde falhou com o código ISSUE_ERROR_${escaparHtml(codigo)}, ` +
      `um problema da PsiAgente (não do cadastro do profissional). Enquanto não for resolvido, afeta todos os profissionais.</p>` +
      `<p>Mensagem mostrada ao profissional: ${escaparHtml(mensagem)}</p>` +
      `<p>Recibos afetados nesta passada:</p><ul>${lista}</ul>`,
  };
}

// ------------------------------------------------------------------ consulta em páginas

// Lê `consulta()` em páginas por id (cursor) e devolve até `limite` linhas que passam em `vale`.
async function coletar(consulta, vale, limite, tamanhoPagina) {
  const achadas = [];
  let ultimoId = 0;
  for (let pagina = 0; pagina < MAXIMO_DE_PAGINAS && achadas.length < limite; pagina += 1) {
    const { data, error } = await consulta().gt("id", ultimoId).order("id", { ascending: true }).limit(tamanhoPagina);
    if (error) throw new Error(error.message);
    const linhas = data ?? [];
    for (const linha of linhas) {
      if (vale(linha)) achadas.push(linha);
      if (achadas.length >= limite) break;
    }
    if (linhas.length < tamanhoPagina) break;
    ultimoId = linhas[linhas.length - 1].id;
  }
  return achadas;
}

// Todos os emissores em modo Rebots, em páginas por owner (chave única, ordem estável). Avança o
// deslocamento pelo que cada página realmente trouxe e só para numa página vazia: se o teto de
// linhas do servidor for menor que a página pedida, nenhuma linha é pulada.
async function listarEmissoresRebots(admin, tamanhoPagina, log) {
  const emissores = [];
  for (let pagina = 0; pagina < MAXIMO_DE_PAGINAS_EMISSORES; pagina += 1) {
    const { data, error } = await admin
      .from("ReceitaSaudeEmissor")
      .select("owner, issuer_code, emissor_ativo_em, emissor_ambiente, bloqueio_codigo")
      .eq("modo", "rebots")
      .order("owner", { ascending: true })
      .range(emissores.length, emissores.length + tamanhoPagina - 1);
    if (error) throw new Error(error.message);
    if (!data?.length) return emissores;
    emissores.push(...data);
  }
  log.error(`[receita-saude/varredura] mais de ${emissores.length} emissores: os demais ficam para uma próxima versão.`);
  return emissores;
}

// ------------------------------------------------------------------ varredura

/**
 * @param {object} admin cliente do Supabase com chave de serviço
 * @param {{
 *   cliente: object|null, listarLinhas: (owner: string) => (periodo: object) => Promise<object[]>,
 *   acessoPermitido: (owner: string, emissor: object) => Promise<boolean>,
 *   enviarAlerta: (mensagem: { para: string, subject: string, html: string }) => Promise<void>,
 *   agora: Date, ambiente: string|null, hoje?: string, log?: Pick<Console, "error">,
 *   entrega?: object, tamanhoPagina?: number
 * }} deps `cliente` e `ambiente` nulos (Rebots sem configuração) pulam a criação e o envio, mas a
 *   entrega e os alertas seguem. `acessoPermitido` ausente também pula a criação e o envio (falha
 *   fechada, R25). `hoje` (dia de Brasília) vem de hojeISO(agora) quando ausente.
 *   `entrega` repassa os envios injetados a entregarRecibo (testes); `tamanhoPagina` é só dos testes.
 * @returns {Promise<{ criados: number, enviados: number, entregues: number, alertas: number, esgotadas: number }>}
 */
export async function executarVarredura(admin, deps) {
  const { cliente, listarLinhas, enviarAlerta, ambiente, acessoPermitido } = deps;
  const agora = deps.agora ?? new Date();
  const hoje = deps.hoje ?? hojeISO(agora);
  const log = deps.log ?? console;
  const tamanhoPagina = deps.tamanhoPagina ?? TAMANHO_PAGINA;
  const resumo = { criados: 0, enviados: 0, entregues: 0, alertas: 0, esgotadas: 0 };

  // (1) e (2) criação e envio, por profissional.
  if (!cliente || !ambiente) {
    log.error("[receita-saude/varredura] Rebots sem configuração: criação e envio de recibos pulados.");
  } else if (typeof acessoPermitido !== "function") {
    log.error("[receita-saude/varredura] sem verificação de acesso (plano e liberação): criação e envio de recibos pulados.");
  } else {
    try {
      const emissores = await listarEmissoresRebots(admin, tamanhoPagina, log);

      for (const emissor of emissores.filter((e) => emissorAtivoNoAmbiente(e, ambiente))) {
        try {
          const feito = await processarProfissional(admin, emissor.owner, {
            cliente,
            listarLinhas: listarLinhas(emissor.owner),
            acessoPermitido,
            hoje,
            ambiente,
            log,
          });
          resumo.criados += feito.criados;
          resumo.enviados += feito.enviados;
        } catch (erro) {
          log.error(`[receita-saude/varredura] profissional ${emissor.owner}: ${erro?.message ?? erro}`);
        }
      }
    } catch (erro) {
      log.error(`[receita-saude/varredura] falha ao listar emissores: ${erro?.message ?? erro}`);
    }
  }

  // (3) entrega dos recibos emitidos.
  try {
    // Uma consulta por canal, só com o que cada um realmente precisa (sem or/and: o filtro final é
    // deveTentarEntrega). Recibo sem nenhum canal pendente não entra e não ocupa o lote.
    // Só entram recibos emitidos há pelo menos MINUTOS_ESPERA_REENTREGA_APOS_EMISSAO: a entrega
    // imediata do callback (after) ainda pode estar reivindicando os canais, e a varredura não
    // deve disputá-los com ela. Sem emitido_em (não deveria existir) o recibo entra igual, para
    // nunca ficar de fora para sempre.
    const emitidoAte = new Date(agora.getTime() - MINUTOS_ESPERA_REENTREGA_APOS_EMISSAO * MINUTO_MS).toISOString();
    const baseEntrega = () =>
      admin
        .from(RECIBOS)
        .select(COLUNAS_ENTREGA)
        .eq("status", "emitido")
        .eq("ambiente", "producao")
        .lt("tentativas_entrega", LIMITE_TENTATIVAS_ENTREGA)
        .not("pdf_base64", "is", null)
        .or(`emitido_em.is.null,emitido_em.lte.${emitidoAte}`);
    const consultas = [
      () => baseEntrega().is("enviada_email_em", null).not("pagador_email", "is", null),
      () => baseEntrega().is("enviada_whatsapp_em", null).not("pagador_telefone", "is", null),
      () => baseEntrega().is("copia_profissional_em", null),
    ];
    const porId = new Map();
    for (const consulta of consultas) {
      for (const recibo of await coletar(consulta, deveTentarEntrega, LIMITE_POR_CATEGORIA, tamanhoPagina)) {
        porId.set(recibo.id, recibo);
      }
    }
    const candidatos = [...porId.values()].sort((a, b) => a.id - b.id).slice(0, LIMITE_POR_CATEGORIA);

    for (const recibo of candidatos) {
      try {
        const resultado = await entregarRecibo(admin, recibo.id, deps.entrega);
        const decisao = decidirPosEntrega(recibo.tentativas_entrega, resultado);
        // Banco fora do ar na leitura do recibo: não grava nada (o motivo já foi para o log da
        // entrega) e o recibo segue candidato na próxima varredura.
        if (decisao.adiada) continue;
        if (Object.values(resultado).includes("enviado")) resumo.entregues += 1;

        // Otimista: só conta se ninguém mexeu na contagem entre a leitura e agora. O filtro de status
        // evita encerrar em silêncio um recibo que estava só em cancelamento (entrega "pulada").
        let gravacao = admin
          .from(RECIBOS)
          .update({ tentativas_entrega: decisao.novaContagem, updated_at: new Date().toISOString() })
          .eq("id", recibo.id)
          .eq("status", "emitido")
          .eq("tentativas_entrega", recibo.tentativas_entrega ?? 0);
        // Encerrar em silêncio ("tudo pulado") também exige que o recibo não tenha mudado desde a
        // leitura: toda reivindicação ou devolução de canal grava updated_at. Se a entrega do
        // callback reivindicou os canais no meio, o "pulado" é dela, não ausência de trabalho; se ela
        // falhar e devolver os canais, o recibo continua com as tentativas e a próxima varredura repete.
        if (decisao.encerradaEmSilencio) {
          gravacao = recibo.updated_at == null ? gravacao.is("updated_at", null) : gravacao.eq("updated_at", recibo.updated_at);
        }
        const { error } = await gravacao;
        if (error) log.error(`[receita-saude/varredura] tentativa não gravada (recibo ${recibo.id}): ${error.message}`);

        if (decisao.esgotada) resumo.esgotadas += 1;
      } catch (erro) {
        log.error(`[receita-saude/varredura] erro na entrega (recibo ${recibo.id}): ${erro?.message ?? erro}`);
      }
    }
  } catch (erro) {
    log.error(`[receita-saude/varredura] falha ao buscar recibos para entrega: ${erro?.message ?? erro}`);
  }

  // (4) alertas por e-mail.
  const profissionais = new Map();
  async function buscarProfissional(owner) {
    if (!profissionais.has(owner)) {
      const { data, error } = await admin.from("Usuarios").select("nome, email").eq("id_user", owner).maybeSingle();
      if (error) throw new Error(error.message);
      profissionais.set(owner, data ?? null);
    }
    return profissionais.get(owner);
  }

  async function marcarAlertado(recibo) {
    const instante = new Date().toISOString();
    const { error } = await admin
      .from(RECIBOS)
      .update({ alertada_em: instante, updated_at: instante })
      .eq("id", recibo.id)
      .is("alertada_em", null);
    if (error) log.error(`[receita-saude/varredura] alertada_em não gravado (recibo ${recibo.id}): ${error.message}`);
  }

  // Envia o alerta ao profissional e grava alertada_em depois de QUALQUER tentativa: o envio por
  // enviarEmailResend enfileira a própria falha (a fila é dona dos reenvios); regravar a cada hora
  // só duplicaria. Sem e-mail, grava mesmo assim para o recibo não ocupar o lote. Devolve
  // { tentou, profissional }.
  async function alertar(recibo, tipo) {
    const profissional = await buscarProfissional(recibo.owner);
    if (!textoPreenchido(profissional?.email)) {
      log.error(`[receita-saude/varredura] profissional sem e-mail; alerta não enviado (recibo ${recibo.id})`);
      await marcarAlertado(recibo);
      return { tentou: false, profissional };
    }
    const { subject, html } = montarEmailAlertaRecibo({ tipo, recibo, nomeProfissional: profissional.nome });
    try {
      await enviarAlerta({ para: String(profissional.email).trim(), subject, html });
    } catch (erro) {
      log.error(`[receita-saude/varredura] e-mail de alerta falhou (recibo ${recibo.id}); fila assume: ${erro?.message ?? erro}`);
    }
    await marcarAlertado(recibo);
    return { tentou: true, profissional };
  }

  // R10: erro de plataforma promete ao profissional que "a equipe foi avisada"; este é o aviso.
  async function avisarAdministradores(grupos) {
    try {
      const { data, error } = await admin.from("Usuarios").select("email").eq("role", "admin").not("email", "is", null);
      if (error) throw new Error(error.message);
      const emails = [...new Set((data ?? []).map((u) => String(u.email ?? "").trim()).filter(Boolean))];
      if (emails.length === 0) {
        log.error("[receita-saude/varredura] erro de plataforma, mas nenhum administrador com e-mail para avisar.");
        return;
      }
      for (const [codigo, grupo] of grupos) {
        const { subject, html } = montarEmailAlertaAdmin({ codigo, mensagem: grupo.mensagem, itens: grupo.itens });
        for (const para of emails) {
          try {
            await enviarAlerta({ para, subject, html });
          } catch (erro) {
            log.error(`[receita-saude/varredura] aviso ao administrador falhou (ISSUE_ERROR_${codigo}): ${erro?.message ?? erro}`);
          }
        }
      }
    } catch (erro) {
      log.error(`[receita-saude/varredura] falha ao avisar administradores: ${erro?.message ?? erro}`);
    }
  }

  const limiteParado = new Date(agora.getTime() - HORAS_PROCESSANDO_PARA_ALERTA * HORA_MS).toISOString();
  const baseAlerta = () => admin.from(RECIBOS).select(COLUNAS_ALERTA).is("alertada_em", null);
  const categorias = [
    {
      tipo: "erro",
      consulta: () => baseAlerta().eq("status", "erro"),
      vale: deveAlertarErro,
    },
    {
      tipo: "parado",
      consulta: () => baseAlerta().eq("status", "processando").lte("updated_at", limiteParado),
      vale: (recibo) => deveAlertarProcessandoParado(recibo, agora),
    },
    {
      tipo: "entrega",
      consulta: () =>
        baseAlerta()
          .eq("status", "emitido")
          .eq("ambiente", "producao")
          .gte("tentativas_entrega", LIMITE_TENTATIVAS_ENTREGA)
          .not("ultimo_erro", "is", null),
      vale: deveAlertarEntregaEsgotada,
    },
  ];

  const errosDePlataforma = new Map();
  for (const { tipo, consulta, vale } of categorias) {
    try {
      for (const recibo of await coletar(consulta, vale, LIMITE_POR_CATEGORIA, tamanhoPagina)) {
        try {
          const { tentou, profissional } = await alertar(recibo, tipo);
          if (tentou) resumo.alertas += 1;
          if (tipo === "erro") {
            const interpretado = interpretarErroDoRecibo(recibo);
            if (interpretado.escopo === "plataforma") {
              const grupo = errosDePlataforma.get(interpretado.codigo) ?? { mensagem: interpretado.mensagem, itens: [] };
              grupo.itens.push({ reciboId: recibo.id, nomeProfissional: profissional?.nome ?? "" });
              errosDePlataforma.set(interpretado.codigo, grupo);
            }
          }
        } catch (erro) {
          log.error(`[receita-saude/varredura] erro no alerta ${tipo} (recibo ${recibo.id}): ${erro?.message ?? erro}`);
        }
      }
    } catch (erro) {
      log.error(`[receita-saude/varredura] falha ao buscar alertas ${tipo}: ${erro?.message ?? erro}`);
    }
  }
  if (errosDePlataforma.size > 0) await avisarAdministradores(errosDePlataforma);

  return resumo;
}
