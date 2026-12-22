// Validação local dos recibos do Receita Saúde, antes de gastar um processamento
// (R$ 0,31) numa chamada à Rebots que já se sabe que vai falhar.
// Datas são sempre strings YYYY-MM-DD; a aritmética é feita sem `Date`, para não
// depender do fuso da máquina.

import { formatarDataBR } from "../carne-leao-txt.js";
import { LIMITE_DESCRICAO, VALOR_MAXIMO } from "./constantes.js";

// ---------------------------------------------------------------- CPF

// O `cpfValido` de carne-leao-txt.js só confere que há 11 dígitos; aqui o
// recibo exige também os dígitos verificadores (a Receita recusa o resto).
export function cpfComDigitosValidos(cpf) {
  const digitos = String(cpf ?? "").replace(/\D/g, "");
  if (digitos.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(digitos)) return false;

  const numeros = digitos.split("").map(Number);
  const verificador = (quantidade) => {
    let soma = 0;
    for (let i = 0; i < quantidade; i++) soma += numeros[i] * (quantidade + 1 - i);
    return ((soma * 10) % 11) % 10;
  };
  return verificador(9) === numeros[9] && verificador(10) === numeros[10];
}

function soDigitos(cpf) {
  return String(cpf ?? "").replace(/\D/g, "");
}

// ---------------------------------------------------------------- CRP

// A Rebots espera "CRP-UU/NNNNN"; o cadastro é texto livre. Aceita com ou sem o
// prefixo "CRP", com espaço ou hífen depois dele, região com 1 ou 2 dígitos e
// número de 4 a 6 dígitos (o número não é completado nem alterado).
export function normalizarRegistroCrp(texto) {
  if (typeof texto !== "string") return null;
  const m = texto.trim().match(/^(?:crp[\s:.-]*)?(\d{1,2})\s*\/\s*(\d{4,6})$/i);
  if (!m) return null;
  const regiao = m[1].padStart(2, "0");
  if (regiao === "00") return null;
  return `CRP-${regiao}/${m[2]}`;
}

// ---------------------------------------------------------------- Descrição

// Uma sessão: "Atendimento psicologico". Várias: lista das datas (ordenadas, sem
// repetir). Se a lista passar do limite da Rebots, resume em "de X a Y (N sessoes)",
// para não bloquear quem paga o mês inteiro.
export function montarDescricao(datasAtendimento) {
  const datas = [...new Set(datasAtendimento)].sort();
  if (datas.length <= 1) return "Atendimento psicologico";

  const lista = `Atendimentos psicologicos realizados em: ${datas.map(formatarDataBR).join(", ")}`;
  if (lista.length <= LIMITE_DESCRICAO) return lista;

  return (
    "Atendimentos psicologicos realizados de " +
    `${formatarDataBR(datas[0])} a ${formatarDataBR(datas[datas.length - 1])} ` +
    `(${datas.length} sessoes)`
  );
}

// ---------------------------------------------------------------- Datas

function bissexto(ano) {
  return ano % 4 === 0 && (ano % 100 !== 0 || ano % 400 === 0);
}

function diasNoMes(ano, mes) {
  if (mes === 2) return bissexto(ano) ? 29 : 28;
  return [4, 6, 9, 11].includes(mes) ? 30 : 31;
}

function dataISOValida(texto) {
  if (typeof texto !== "string") return false;
  const m = texto.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const [ano, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return mes >= 1 && mes <= 12 && dia >= 1 && dia <= diasNoMes(ano, mes);
}

// Prazo da Receita: o pagamento pode ser lançado até o último dia de fevereiro do
// ano seguinte ao da data do pagamento.
function ultimoDiaDoPrazo(dataPagamento) {
  const anoSeguinte = Number(dataPagamento.slice(0, 4)) + 1;
  const ano = String(anoSeguinte).padStart(4, "0");
  return `${ano}-02-${diasNoMes(anoSeguinte, 2)}`;
}

// ---------------------------------------------------------------- Recibo

function numeroDoValor(valor) {
  if (typeof valor === "number") return valor;
  if (typeof valor === "string" && valor.trim() !== "") return Number(valor);
  return Number.NaN;
}

const recusa = (motivo) => ({ ok: false, motivo });

// Devolve { ok: true } ou { ok: false, motivo } com o primeiro problema encontrado.
// `r.dataPagamento` e `ctx.hoje` em YYYY-MM-DD; `ctx.hoje` é o dia de hoje em Brasília.
export function validarRecibo(r, ctx) {
  if (!cpfComDigitosValidos(r.cpfPagador)) {
    return recusa("CPF do pagador inválido: confira o cadastro do responsável.");
  }
  if (!cpfComDigitosValidos(r.cpfBeneficiario)) {
    return recusa("CPF do beneficiário inválido: confira o cadastro do paciente.");
  }
  if (soDigitos(r.cpfPagador) === soDigitos(ctx.cpfEmissor)) {
    return recusa(
      "O profissional não pode ser o pagador do próprio recibo: o Receita Saúde não aceita esse lançamento.",
    );
  }

  // Compara em centavos para não depender de ponto flutuante nos limites.
  const valor = numeroDoValor(r.valor);
  if (!Number.isFinite(valor)) return recusa("Valor do pagamento inválido.");
  const centavos = Math.round(valor * 100);
  if (centavos < 1) return recusa("O valor do pagamento deve ser maior que zero.");
  if (centavos > Math.round(VALOR_MAXIMO * 100)) {
    return recusa("O valor do pagamento passa do máximo aceito em um recibo (R$ 99.999.999,99).");
  }

  if (!dataISOValida(r.dataPagamento)) return recusa("Data do pagamento inválida.");
  if (!dataISOValida(ctx.hoje)) return recusa("Data de referência (hoje) inválida.");
  if (r.dataPagamento > ctx.hoje) {
    return recusa("A data do pagamento está no futuro: o recibo só pode ser emitido depois dela.");
  }
  if (ctx.hoje > ultimoDiaDoPrazo(r.dataPagamento)) {
    return recusa(
      "Prazo vencido: o pagamento só pode ser lançado até o último dia de fevereiro do ano seguinte.",
    );
  }

  if (typeof r.descricao !== "string") return recusa("Descrição do atendimento ausente.");
  if (r.descricao.length > LIMITE_DESCRICAO) {
    return recusa(`A descrição passa de ${LIMITE_DESCRICAO} caracteres.`);
  }

  return { ok: true };
}
