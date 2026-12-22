// Regras puras da entrega do recibo do Receita Saúde (quem recebe e o que diz o texto).
// O envio de verdade (e-mail, WhatsApp, anexo do PDF) fica em quem chama esta camada.
import { canaisDeEntrega, escaparHtml } from "../nota-fiscal.js";
import { emailValido, nomeParaRemetente } from "../cobranca-envio.js";
import { formatarMoeda } from "../formatar-moeda.js";

// Nada de sandbox chega a paciente nem ao profissional: fora de produção tudo é false.
// A cópia ao profissional é um e-mail próprio, independente de o pagador ter e-mail.
export function canaisDoRecibo({
  ambiente,
  pagadorEmail,
  pagadorTelefone,
  optInWhatsapp,
  jaEnviadoEmail,
  jaEnviadoWhatsapp,
  jaCopiouProfissional,
  emailProfissional,
}) {
  const producao = ambiente === "producao";
  const { email, whatsapp } = canaisDeEntrega({
    ambiente,
    tomador: {
      email: emailValido(pagadorEmail) ? pagadorEmail : null,
      telefone: pagadorTelefone,
    },
    optInWhatsapp,
    jaEnviadoEmail,
    jaEnviadoWhatsapp,
  });
  const copiaProfissional = producao && emailValido(emailProfissional) && !jaCopiouProfissional;
  return { email, whatsapp, copiaProfissional };
}

const ESTILO_CORPO = "font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#222";

const aparar = (valor) => String(valor ?? "").replace(/\s+/g, " ").trim();

const envolver = (paragrafos) =>
  `<div style="${ESTILO_CORPO}">${paragrafos.map((p) => `<p>${p}</p>`).join("")}</div>`;

const saudacao = (nome) => (aparar(nome) ? `Olá, ${escaparHtml(aparar(nome))}.` : "Olá.");

// "2027-01-10" (ou ISO completo) vira "10/01/2027"; qualquer outra coisa segue como veio.
function formatarData(valor) {
  const texto = aparar(valor);
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/.exec(texto);
  return iso ? `${iso[3]}/${iso[2]}/${iso[1]}` : texto;
}

// E-mail ao pagador: o PDF do recibo segue em anexo; o texto não afirma nada além dele.
export function montarEmailRecibo({ pagadorNome, nomeProfissional } = {}) {
  const profissional = aparar(nomeProfissional);
  const sufixo = profissional ? ` com ${escaparHtml(profissional)}` : "";
  const nomeNoAssunto = nomeParaRemetente(nomeProfissional);
  return {
    subject: nomeNoAssunto ? `Recibo do Receita Saúde - ${nomeNoAssunto}` : "Recibo do Receita Saúde",
    html: envolver([
      saudacao(pagadorNome),
      `Segue em anexo o Recibo do Receita Saúde referente ao seu atendimento${sufixo}.`,
      "Guarde este documento para os seus registros.",
    ]),
  };
}

// Cópia ao profissional: avisa que o recibo foi emitido e traz o PDF em anexo.
export function montarEmailCopiaProfissional({ pagadorNome, valor, dataPagamento, nomeProfissional } = {}) {
  const pagador = aparar(pagadorNome);
  const data = formatarData(dataPagamento);
  const nomeNoAssunto = nomeParaRemetente(pagadorNome);
  const detalhes = [
    pagador ? `Pagador: ${escaparHtml(pagador)}` : null,
    `Valor: ${escaparHtml(formatarMoeda(valor))}`,
    data ? `Data do pagamento: ${escaparHtml(data)}` : null,
  ].filter(Boolean);
  return {
    subject: nomeNoAssunto
      ? `Cópia do recibo do Receita Saúde - ${nomeNoAssunto}`
      : "Cópia do recibo do Receita Saúde",
    html: envolver([
      saudacao(nomeProfissional),
      "Um recibo do Receita Saúde foi emitido. Segue a cópia em anexo.",
      detalhes.join("<br>"),
    ]),
  };
}

// WhatsApp é texto puro: o PDF vai como documento, com esta legenda.
export function montarMensagemWhatsappRecibo({ nomeProfissional } = {}) {
  const profissional = aparar(nomeProfissional);
  return `Recibo do Receita Saúde referente ao seu atendimento${profissional ? ` com ${profissional}` : ""}.`;
}
