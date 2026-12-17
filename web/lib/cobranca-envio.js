// Regras do envio da cobrança por e-mail e do atalho para o WhatsApp. Puras: nada
// aqui toca rede ou banco; a ação de servidor junta tudo.
import { escaparHtml, normalizarTelefoneWhatsapp } from "./nota-fiscal.js";
import { montarCobrancaDoRelatorio } from "./relatorio-cobrancas.js";

// O que a tela de envio em lote e a ação precisam ler de cada Cobranca: o que o
// relatório lê, mais os contatos e os envios já feitos.
export const CAMPOS_DO_ENVIO =
  "id, owner, paciente, valor_total, periodo_referencia, Paciente(nome, email, telefone), ResponsavelFinanceiro:responsavel_financeiro(id, nome, email, telefone, paciente_vinculado, Paciente:paciente_vinculado(email, telefone)), CobrancaSessao(ativa, valor, Sessao(data, horario, paciente, Paciente(nome))), CobrancaEnvio(situacao, created_at, destinatario)";

// Linha do banco no formato que as regras de envio esperam.
export function montarCobrancaParaEnvio(linha, chavePix = null) {
  return {
    ...montarCobrancaDoRelatorio(linha, chavePix),
    owner: linha.owner,
    paciente: {
      id: Number(linha.paciente),
      email: linha.Paciente?.email ?? null,
      telefone: linha.Paciente?.telefone ?? null,
    },
    envios: (linha.CobrancaEnvio ?? []).map((e) => ({
      situacao: e.situacao,
      created_at: e.created_at,
      destinatario: e.destinatario,
    })),
  };
}

export const LIMITE_TEXTO = 3000;
export const SEGUNDOS_ENTRE_ENVIOS = 60;

const ENDERECO_DE_ENVIO = "no-reply@psiagente.com.br";
const LIMITE_NOME = 60;
const PROIBIDOS_NO_NOME = new Set(['"', "<", ">", ",", ";", String.fromCharCode(92)]);

export function emailValido(valor) {
  return /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]{2,}$/.test(String(valor ?? "").trim());
}

// O paciente é quem paga: o responsável é ele mesmo e a cobrança não é conjunta.
function pagaOProprio(cobranca) {
  const vinculado = cobranca.ResponsavelFinanceiro?.paciente_vinculado;
  return (
    (cobranca.nomes_pacientes ?? []).length <= 1 && vinculado != null && Number(vinculado) === Number(cobranca.paciente?.id)
  );
}

const aparar = (v) => String(v ?? "").trim();

// O contato do responsável vale sempre; na falta, o da ficha de paciente de quem paga
// (um menor com responsável nunca recebe a cobrança do responsável).
export function destinatarioDaCobranca(cobranca) {
  let email = aparar(cobranca.ResponsavelFinanceiro?.email);
  if (!email) email = aparar(cobranca.ResponsavelFinanceiro?.Paciente?.email);
  if (!email && pagaOProprio(cobranca)) email = aparar(cobranca.paciente?.email);
  if (!email) return { email: null, motivo: "sem_email" };
  if (!emailValido(email)) return { email: null, motivo: "email_invalido" };
  return { email, motivo: "ok" };
}

export function telefoneDeQuemPaga(cobranca) {
  const responsavel = cobranca.ResponsavelFinanceiro;
  const candidatos = [responsavel?.telefone, responsavel?.Paciente?.telefone];
  if (pagaOProprio(cobranca)) candidatos.push(cobranca.paciente?.telefone);
  for (const telefone of candidatos) {
    const numero = normalizarTelefoneWhatsapp(telefone);
    if (numero) return numero;
  }
  return null;
}

// Onde cadastrar o contato de quem paga: na ficha do paciente quando é ele mesmo, senão
// na do responsável financeiro.
export function caminhoParaCadastrarContato(cobranca) {
  if (pagaOProprio(cobranca)) return `/pacientes/${cobranca.paciente.id}/editar`;
  const responsavel = cobranca.ResponsavelFinanceiro?.id;
  return responsavel ? `/responsaveis-financeiros/${responsavel}/editar` : null;
}

export function mensagemSemDestinatario(motivo) {
  return motivo === "email_invalido" ? "O e-mail cadastrado parece inválido." : "Sem e-mail cadastrado.";
}

export function validarTextoDoEnvio(texto) {
  const limpo = String(texto ?? "").replaceAll("\r", "").trim();
  if (!limpo) return { ok: false, erro: "Escreva a mensagem antes de enviar." };
  if (limpo.length > LIMITE_TEXTO) return { ok: false, erro: `A mensagem passa de ${LIMITE_TEXTO} caracteres.` };
  return { ok: true, texto: limpo };
}

// O nome vai dentro do cabeçalho From: sem aspas, sinais de maior e menor, vírgula,
// ponto e vírgula, barra invertida nem caracteres de controle (quebra de linha
// injetaria cabeçalhos).
export function nomeParaRemetente(nome) {
  const limpo = [...String(nome ?? "")]
    .map((ch) => {
      const codigo = ch.charCodeAt(0);
      return codigo < 32 || codigo === 127 ? " " : ch;
    })
    .filter((ch) => !PROIBIDOS_NO_NOME.has(ch))
    .join("");
  return limpo.split(/\s+/).filter(Boolean).join(" ").slice(0, LIMITE_NOME).trim();
}

export function remetenteDaCobranca(nome) {
  const seguro = nomeParaRemetente(nome);
  return `"${seguro ? `${seguro} via PsiAgente` : "PsiAgente"}" <${ENDERECO_DE_ENVIO}>`;
}

export function assuntoDaCobranca(nome) {
  const seguro = nomeParaRemetente(nome);
  return seguro ? `Pagamento em aberto - ${seguro}` : "Pagamento em aberto";
}

// Negrito do WhatsApp: *texto*, sem espaço junto dos asteriscos e numa só linha.
const NEGRITO = /\*(\S(?:[^*\n]*\S)?)\*/g;

export function montarEmailDaCobranca({ texto, nomeProfissional }) {
  const nome = nomeParaRemetente(nomeProfissional);
  const rodape = `Mensagem enviada ${nome ? `por ${nome} ` : ""}pelo PsiAgente. Para falar com o profissional, responda este e-mail.`;
  const corpo = escaparHtml(texto).replace(NEGRITO, "<strong>$1</strong>").replaceAll("\n", "<br>");
  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#222">${corpo}` +
    `<hr style="border:0;border-top:1px solid #ddd;margin:24px 0 8px">` +
    `<p style="font-size:12px;color:#666;margin:0">${escaparHtml(rodape)}</p></div>`;
  return { html, text: `${String(texto).replace(NEGRITO, "$1")}\n\n${rodape}` };
}

// Devolve a mensagem de recusa, ou null quando pode enviar.
export function bloqueioDoEnvio({ cobranca, usuarioId, envios, agora }) {
  if (!usuarioId || cobranca?.owner !== usuarioId) return "Esta cobrança não é sua.";
  if (cobranca.situacao !== "aberta") return "Só cobranças em aberto podem ser enviadas.";
  if ((cobranca.sessoes ?? []).length === 0) return "A cobrança não tem sessões ativas.";
  const limite = agora.getTime() - SEGUNDOS_ENTRE_ENVIOS * 1000;
  const recente = (envios ?? []).some((e) => e.situacao === "enviado" && new Date(e.created_at).getTime() > limite);
  return recente ? "Esta cobrança acabou de ser enviada. Aguarde um minuto para enviar de novo." : null;
}

export function mensagemErroDoProvedor({ status }) {
  if (status === 400 || status === 422) return "O provedor recusou o endereço ou a mensagem.";
  if (status === 429) return "Muitos envios seguidos. Tente de novo em instantes.";
  if (status === 401 || status === 403) return "O envio de e-mail não está configurado.";
  return "Não foi possível enviar agora. Tente de novo.";
}

// "dd/mm/aaaa hh:mm" no horário de Brasília.
export function dataHoraBrasilia(iso) {
  if (!iso) return "";
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return "";
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(data)
      .map((p) => [p.type, p.value]),
  );
  return `${partes.day}/${partes.month}/${partes.year} ${partes.hour}:${partes.minute}`;
}
