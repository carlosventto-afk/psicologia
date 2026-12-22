// Entrega do recibo do Receita Saúde: e-mail e WhatsApp ao pagador e cópia ao profissional.
//
// Contrato: entregarRecibo NUNCA lança. Cada canal (e-mail, WhatsApp, cópia) é independente
// (a falha de um não impede os outros) e idempotente (coluna *_em já preenchida nunca reenvia).
// Só entrega recibo emitido, em produção e com PDF; sandbox nunca chega a paciente nem a
// profissional.
//
// Estado de cada canal: "enviado" | "falhou" | "pulado" (não havia o que fazer: recibo que não é
// para entregar, canal sem destino ou já enviado) | "adiado" (o banco não deixou ler o recibo, o
// profissional ou o paciente: nada foi reivindicado nem tentado e repetir é seguro). "adiado" nunca vira "pulado", porque quem
// chama pode contar "tudo pulado" como "nada a entregar" e encerrar o recibo (a varredura faz isso).
//
// Cada canal é reivindicado (claim) ANTES do envio por um update condicional em
// <coluna>_em IS NULL e devolvido se o envio falhar: no máximo um envio por canal, mesmo com
// chamadas concorrentes (callback da Rebots, reprocessador). Mesmo padrão de web/lib/nfse-entrega.js.
//
// `ultimo_erro` é compartilhado com as falhas de cancelamento: aqui só se grava o que começa
// com "Falha na entrega (" e só se apaga o que começa com ele. Contar `tentativas_entrega`
// é do reprocessador, não desta função.
//
// Imports relativos, para rodar sob `node --test` sem o alias "@/".

import { sendEmail } from "../email.js";
import { enviarDocumentoWhatsApp } from "../whatsapp.js";
import { normalizarTelefoneWhatsapp } from "../nota-fiscal.js";
import {
  canaisDoRecibo,
  montarEmailCopiaProfissional,
  montarEmailRecibo,
  montarMensagemWhatsappRecibo,
} from "./entrega-regras.js";

const RECIBOS = "ReciboReceitaSaude";
const NOME_ARQUIVO = "recibo-receita-saude.pdf";
const PREFIXO_FALHA = "Falha na entrega (";

const COLUNA = { email: "enviada_email_em", whatsapp: "enviada_whatsapp_em", copia: "copia_profissional_em" };
const ROTULO = { email: "e-mail", whatsapp: "WhatsApp", copia: "cópia ao profissional" };

const pulados = () => ({ email: "pulado", whatsapp: "pulado", copia: "pulado" });
const adiados = () => ({ email: "adiado", whatsapp: "adiado", copia: "adiado" });

// Reivindica o canal. "ok" = este chamador é o dono (e `instante` é o que ele gravou na coluna: a
// prova de que a reivindicação é dele, usada ao devolvê-la); "perdeu" = outro já reivindicou (ou
// enviou), ou o recibo deixou de estar emitido (cancelamento em andamento); "erro" = falha de
// escrita (fail closed: não envia).
async function reivindicar(supabase, reciboId, canal) {
  const agora = new Date().toISOString();
  const { data, error } = await supabase
    .from(RECIBOS)
    .update({ [COLUNA[canal]]: agora, updated_at: agora })
    .eq("id", reciboId)
    .eq("status", "emitido")
    .is(COLUNA[canal], null)
    .select("id");
  if (error) return { estado: "erro", erro: error };
  return Array.isArray(data) && data.length > 0 ? { estado: "ok", instante: agora } : { estado: "perdeu" };
}

// Devolve a reivindicação após falha de envio, para permitir nova tentativa. Só vale se o canal
// ainda guarda o instante que ESTE chamador gravou: um processo atrasado (cujo canal já foi
// devolvido e reivindicado por outro) não pode apagar a reivindicação alheia.
async function liberar(supabase, reciboId, canal, instante, log) {
  const aviso = `[receita-saude/entrega] recibo ${reciboId}: não liberou a reivindicação de ${canal}`;
  try {
    const { data, error } = await supabase
      .from(RECIBOS)
      .update({ [COLUNA[canal]]: null, updated_at: new Date().toISOString() })
      .eq("id", reciboId)
      .eq(COLUNA[canal], instante)
      .select("id");
    if (error || !data?.length) log.error(aviso);
  } catch {
    log.error(aviso);
  }
}

// Grava as falhas desta chamada ou limpa o texto de falha anterior. Nunca mexe num erro que
// não seja de entrega (o de cancelamento fica). Update por comparação com o valor lido
// (compare-and-swap): se outro escritor mudou `ultimo_erro` no meio, nada é gravado.
async function atualizarUltimoErro(supabase, reciboId, { entradaCanais, erros, resultado, log }) {
  const tentados = Object.values(resultado).filter((r) => r !== "pulado");
  const falhou = erros.length > 0;
  const tudoCerto = !falhou && tentados.length > 0 && tentados.every((r) => r === "enviado");
  if (!falhou && !tudoCerto) return;

  const { data: atual, error } = await supabase
    .from(RECIBOS)
    .select("ultimo_erro, enviada_email_em, enviada_whatsapp_em, copia_profissional_em")
    .eq("id", reciboId)
    .maybeSingle();
  if (error || !atual) {
    log.error(`[receita-saude/entrega] recibo ${reciboId}: ultimo_erro não lido`);
    return;
  }

  const valor = atual.ultimo_erro ?? null;
  if (valor !== null && valor !== "" && !String(valor).startsWith(PREFIXO_FALHA)) return;

  if (tudoCerto) {
    if (valor === null) return;
    // Uma chamada concorrente pode ter falhado e liberado um canal que ainda está pendente:
    // a falha dela continua valendo.
    const pendentes = canaisDoRecibo({
      ...entradaCanais,
      jaEnviadoEmail: Boolean(atual.enviada_email_em),
      jaEnviadoWhatsapp: Boolean(atual.enviada_whatsapp_em),
      jaCopiouProfissional: Boolean(atual.copia_profissional_em),
    });
    if (pendentes.email || pendentes.whatsapp || pendentes.copiaProfissional) return;
  }

  const ultimo_erro = falhou ? `${PREFIXO_FALHA}${erros.join("; ")})` : null;
  const consulta = supabase
    .from(RECIBOS)
    .update({ ultimo_erro, updated_at: new Date().toISOString() })
    .eq("id", reciboId);
  const { data, error: erroEscrita } = await (valor === null
    ? consulta.is("ultimo_erro", null)
    : consulta.eq("ultimo_erro", valor)
  ).select("id");
  if (erroEscrita || !data?.length) {
    log.error(`[receita-saude/entrega] recibo ${reciboId}: ultimo_erro não gravado`);
  }
}

/**
 * Entrega o recibo emitido: e-mail ao pagador, WhatsApp (se o paciente deu opt-in) e cópia por
 * e-mail ao profissional. Nunca lança.
 *
 * `injetados` troca os envios nos testes: `enviarEmail({ to, subject, html, attachments })`
 * (padrão `sendEmail`), `enviarDocumento({ numero, base64, nomeArquivo, legenda })` -> `{ error }`
 * (padrão `enviarDocumentoWhatsApp`) e `log` (padrão `console`). Sem PDF não há entrega, então
 * não existe o envio de texto puro que a entrega da NFS-e tem.
 *
 * @param {object} supabase cliente com chave de serviço
 * @param {number} reciboId
 * @param {{ enviarEmail?: Function, enviarDocumento?: Function, log?: Pick<Console, "error"> }} [injetados]
 * @returns {Promise<{ email: "pulado"|"enviado"|"falhou"|"adiado", whatsapp: "pulado"|"enviado"|"falhou"|"adiado",
 *   copia: "pulado"|"enviado"|"falhou"|"adiado" }>} "adiado" nos três: o recibo, o profissional ou o
 *   paciente não puderam ser lidos (banco)
 */
export async function entregarRecibo(supabase, reciboId, injetados = {}) {
  const enviarEmail = injetados.enviarEmail ?? sendEmail;
  const enviarDocumento = injetados.enviarDocumento ?? enviarDocumentoWhatsApp;
  const log = injetados.log ?? console;

  try {
    const { data: recibo, error: erroRecibo } = await supabase
      .from(RECIBOS)
      .select(
        "id, owner, paciente, status, ambiente, pdf_base64, pagador_nome, pagador_email, pagador_telefone, valor, data_pagamento, enviada_email_em, enviada_whatsapp_em, copia_profissional_em",
      )
      .eq("id", reciboId)
      .maybeSingle();
    if (erroRecibo) {
      // Só o código do banco: a mensagem pode trazer valores de colunas (CPF, e-mail do pagador).
      log.error(
        `[receita-saude/entrega] recibo ${reciboId}: leitura do recibo falhou (código ${erroRecibo.code ?? "desconhecido"}); entrega adiada`,
      );
      return adiados();
    }
    // Ambiente do próprio recibo: sandbox nunca vai ao paciente, nem se o profissional já está
    // em produção. Sem PDF não há o que entregar.
    if (
      !recibo ||
      recibo.status !== "emitido" ||
      recibo.ambiente !== "producao" ||
      !String(recibo.pdf_base64 ?? "").trim()
    ) {
      return pulados();
    }

    const [usuarioRes, pacienteRes] = await Promise.all([
      supabase.from("Usuarios").select("nome, email").eq("id_user", recibo.owner).maybeSingle(),
      supabase.from("Paciente").select("whatsapp_lembrete_opt_in").eq("id", recibo.paciente).maybeSingle(),
    ]);
    // Falha de leitura (banco): nada foi reivindicado nem tentado, então é "adiado" como a leitura do
    // recibo: não consome tentativa e a próxima varredura repete. Tratar como "falhou" esgotava as
    // tentativas em silêncio (sem `ultimo_erro`, o alerta de entrega esgotada não dispara). Só o
    // código do banco vai para o log.
    for (const [tabela, r] of [
      ["Usuarios", usuarioRes],
      ["Paciente", pacienteRes],
    ]) {
      if (r.error) {
        log.error(
          `[receita-saude/entrega] recibo ${reciboId}: leitura de ${tabela} falhou (código ${r.error.code ?? "desconhecido"}); entrega adiada`,
        );
        return adiados();
      }
    }

    const nomeProfissional = usuarioRes.data?.nome ?? "";
    const emailPagador = String(recibo.pagador_email ?? "").trim();
    const emailProfissional = String(usuarioRes.data?.email ?? "").trim();
    const entradaCanais = {
      ambiente: recibo.ambiente,
      pagadorEmail: emailPagador,
      pagadorTelefone: recibo.pagador_telefone,
      optInWhatsapp: pacienteRes.data?.whatsapp_lembrete_opt_in === true,
      emailProfissional,
    };
    const canais = canaisDoRecibo({
      ...entradaCanais,
      jaEnviadoEmail: Boolean(recibo.enviada_email_em),
      jaEnviadoWhatsapp: Boolean(recibo.enviada_whatsapp_em),
      jaCopiouProfissional: Boolean(recibo.copia_profissional_em),
    });

    const resultado = pulados();
    const erros = [];
    const anexos = () => [{ filename: NOME_ARQUIVO, content: recibo.pdf_base64 }];

    // Reivindica, envia e, se falhar, libera. Devolve o estado do canal.
    const entregar = async (canal, enviar) => {
      const claim = await reivindicar(supabase, recibo.id, canal);
      if (claim.estado === "perdeu") return "pulado";
      if (claim.estado === "erro") {
        erros.push(`${ROTULO[canal]}: não foi possível reservar o envio (${claim.erro?.message ?? claim.erro})`);
        return "falhou";
      }
      try {
        await enviar();
        return "enviado";
      } catch (erro) {
        erros.push(`${ROTULO[canal]}: ${erro?.message ?? erro}`);
        await liberar(supabase, recibo.id, canal, claim.instante, log);
        return "falhou";
      }
    };

    if (canais.email) {
      resultado.email = await entregar("email", async () => {
        const { subject, html } = montarEmailRecibo({ pagadorNome: recibo.pagador_nome, nomeProfissional });
        await enviarEmail({ to: emailPagador, subject, html, attachments: anexos() });
      });
    }

    if (canais.whatsapp) {
      resultado.whatsapp = await entregar("whatsapp", async () => {
        const numero = normalizarTelefoneWhatsapp(recibo.pagador_telefone);
        if (!numero) throw new Error("telefone do pagador inválido");
        const resposta = await enviarDocumento({
          numero,
          base64: recibo.pdf_base64,
          nomeArquivo: NOME_ARQUIVO,
          legenda: montarMensagemWhatsappRecibo({ nomeProfissional }),
        });
        if (resposta?.error) throw resposta.error;
      });
    }

    if (canais.copiaProfissional) {
      resultado.copia = await entregar("copia", async () => {
        const { subject, html } = montarEmailCopiaProfissional({
          pagadorNome: recibo.pagador_nome,
          valor: Number(recibo.valor),
          // Coluna DATE: só o dia, sem fuso (nada de new Date, que deslocaria o dia).
          dataPagamento: String(recibo.data_pagamento ?? "").slice(0, 10),
          nomeProfissional,
        });
        await enviarEmail({ to: emailProfissional, subject, html, attachments: anexos() });
      });
    }

    await atualizarUltimoErro(supabase, recibo.id, { entradaCanais, erros, resultado, log });

    if (Object.values(resultado).includes("falhou")) {
      log.error(
        `[receita-saude/entrega] recibo ${recibo.id}: e-mail ${resultado.email}, WhatsApp ${resultado.whatsapp}, cópia ${resultado.copia}`,
      );
    }
    return resultado;
  } catch (erro) {
    log.error(`[receita-saude/entrega] erro inesperado (recibo ${reciboId}): ${erro?.message ?? erro}`);
    return { email: "falhou", whatsapp: "falhou", copia: "falhou" };
  }
}

/**
 * A rota do callback só entrega depois de uma EMISSÃO bem-sucedida que ESTE callback aplicou:
 * "duplicado" (repetição da Rebots), cancelamento, erro e "ignorado" nunca disparam a entrega.
 * @param {{ resultado?: string, acao?: string, sucesso?: boolean, reciboId?: number }|null|undefined} resultado
 *   o que `tratarCallback` devolveu
 * @returns {boolean}
 */
export function entregaDevidaAposCallback(resultado) {
  return (
    resultado?.resultado === "aplicado" &&
    resultado.acao === "issue" &&
    resultado.sucesso === true &&
    Number.isSafeInteger(resultado.reciboId) &&
    resultado.reciboId > 0
  );
}
