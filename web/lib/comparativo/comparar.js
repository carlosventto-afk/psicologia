import { PARAMETROS } from "./parametros-2026.js";
import { calcularPessoaFisica } from "./pessoa-fisica.js";
import { calcularPessoaJuridica } from "./pessoa-juridica.js";

const arredonda = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
const numeroValido = (v) => typeof v === "number" && Number.isFinite(v);

// Diferença menor que max(R$ 50, 1% do faturamento) conta como empate.
export function classificarMelhor(diferenca, faturamento) {
  const tolerancia = Math.max(50, faturamento * 0.01);
  if (Math.abs(diferenca) < tolerancia) return "empate";
  return diferenca > 0 ? "pj" : "pf";
}

export function compararCenarios({ faturamento, despesas = 0, comContribuicoes = true } = {}) {
  if (!numeroValido(faturamento) || faturamento <= 0) {
    return { ok: false, erro: "Informe uma receita mensal maior que zero." };
  }
  if (!numeroValido(despesas) || despesas < 0) {
    return { ok: false, erro: "Informe um valor válido (zero ou maior) para a despesa mensal." };
  }

  const pf = calcularPessoaFisica({ faturamento, despesas, comContribuicoes });
  let pj;
  try {
    pj = calcularPessoaJuridica({
      faturamento,
      despesas,
      contador: PARAMETROS.contadorPadrao,
      comContribuicoes,
    });
  } catch (e) {
    if (e instanceof RangeError) {
      return {
        ok: false,
        erro: "Receita acima do limite do Simples Nacional (R$ 4,8 milhões por ano); o comparativo não se aplica.",
      };
    }
    throw e;
  }

  const diferenca = arredonda(pj.liquido - pf.liquido);
  const melhor = classificarMelhor(diferenca, faturamento);
  const economiaMensal = Math.abs(diferenca);
  return { ok: true, pf, pj, melhor, economiaMensal, economiaAnual: arredonda(economiaMensal * 12) };
}
