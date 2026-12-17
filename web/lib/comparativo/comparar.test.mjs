import test from "node:test";
import assert from "node:assert/strict";
import { compararCenarios, classificarMelhor } from "./comparar.js";
import { calcularPessoaFisica } from "./pessoa-fisica.js";
import { calcularPessoaJuridica } from "./pessoa-juridica.js";

test("faturamento invalido retorna ok:false com mensagem", () => {
  for (const faturamento of [0, -100, NaN, Infinity, undefined, null, "", "abc"]) {
    const r = compararCenarios({ faturamento, despesas: 1000 });
    assert.equal(r.ok, false, String(faturamento));
    assert.equal(typeof r.erro, "string");
    assert.ok(r.erro.length > 0);
  }
});

test("despesa invalida ou negativa retorna ok:false", () => {
  for (const despesas of [-1, NaN, Infinity, "x", null]) {
    assert.equal(compararCenarios({ faturamento: 10000, despesas }).ok, false, String(despesas));
  }
});

test("contador da PJ e sempre 300 e a despesa reduz os dois cenarios", () => {
  const r = compararCenarios({ faturamento: 10000, despesas: 1000 });
  assert.equal(r.ok, true);
  assert.equal(r.pj.contador, 300);
  // PJ a mao (ver pessoa-juridica.test): imposto 908; liquido 10000 - 1000 - 908 - 300 = 7792
  assert.equal(r.pj.liquido, 7792);
  assert.deepEqual(r.pf, calcularPessoaFisica({ faturamento: 10000, despesas: 1000 }));
});

test("despesa omitida vale zero", () => {
  const r = compararCenarios({ faturamento: 10000 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.pj, calcularPessoaJuridica({ faturamento: 10000, despesas: 0, contador: 300 }));
});

test("melhor e economia coerentes com os liquidos", () => {
  const r = compararCenarios({ faturamento: 10000, despesas: 1000 });
  const dif = Math.round((r.pj.liquido - r.pf.liquido) * 100) / 100;
  assert.equal(r.melhor, Math.abs(dif) < 100 ? "empate" : dif > 0 ? "pj" : "pf");
  assert.equal(r.economiaMensal, Math.abs(dif));
  assert.equal(r.economiaAnual, Math.round(r.economiaMensal * 12 * 100) / 100);
});

test("PJ vence com faturamento alto e PF vence com faturamento baixo", () => {
  // Faturamento 30000: PF paga INSS 1695,11 + IRPF na faixa de 27,5% sobre ~28 mil;
  // PJ paga Simples ~9%-10% + pro-labore; PJ deve compensar mesmo com contador.
  assert.equal(compararCenarios({ faturamento: 30000 }).melhor, "pj");
  // Faturamento 3000: PF isenta de IRPF (rendimento <= 5000) e INSS 600; PJ paga Simples 180
  // + INSS do minimo 178,31 + contador 300 = 658,31 > 600.
  assert.equal(compararCenarios({ faturamento: 3000 }).melhor, "pf");
});

test("faturamento fora do Simples retorna ok:false citando o Simples", () => {
  const r = compararCenarios({ faturamento: 500000, despesas: 1000 });
  assert.equal(r.ok, false);
  assert.match(r.erro, /Simples/);
});

test("classificarMelhor: tolerancia max(50, 1% do faturamento)", () => {
  // faturamento 3000: 1% = 30 -> tolerancia 50
  assert.equal(classificarMelhor(49.99, 3000), "empate");
  assert.equal(classificarMelhor(-49.99, 3000), "empate");
  assert.equal(classificarMelhor(50, 3000), "pj");
  assert.equal(classificarMelhor(-50.01, 3000), "pf");
  // faturamento 10000: 1% = 100 -> tolerancia 100
  assert.equal(classificarMelhor(99.99, 10000), "empate");
  assert.equal(classificarMelhor(100.01, 10000), "pj");
  assert.equal(classificarMelhor(-100.01, 10000), "pf");
  assert.equal(classificarMelhor(0, 10000), "empate");
});

test("compararCenarios: empate mantem a diferenca real em economia", () => {
  const r = compararCenarios({ faturamento: 10000, despesas: 1000 });
  const dif = Math.round((r.pj.liquido - r.pf.liquido) * 100) / 100;
  assert.equal(r.melhor, Math.abs(dif) < 100 ? "empate" : dif > 0 ? "pj" : "pf");
  assert.equal(r.economiaMensal, Math.abs(dif));
});

test("sem contribuicoes: PF sem INSS e PJ sem pro-labore no Anexo V", () => {
  const r = compararCenarios({ faturamento: 10000, despesas: 1000, comContribuicoes: false });
  assert.equal(r.pf.inss, 0);
  // IRPF sem a deducao do INSS: 9000 * 0,275 - 908,73 = 1566,27
  assert.equal(r.pf.irpf, 1566.27);
  assert.equal(r.pf.liquido, 7433.73);
  assert.equal(r.pj.proLabore, 0);
  assert.equal(r.pj.inssProLabore, 0);
  assert.equal(r.pj.irrfProLabore, 0);
  assert.equal(r.pj.simples, 1550);
  assert.equal(r.pj.liquido, 7150);
  assert.equal(r.melhor, "pf");
  assert.equal(compararCenarios({ faturamento: 10000, despesas: 1000 }).melhor, "pj");
});

test("sem contribuicoes: Anexo V com parcela a deduzir na faixa 2", () => {
  // RBT12 240000: (240000 * 0,18 - 4500) / 12 = 3225
  assert.equal(compararCenarios({ faturamento: 20000, comContribuicoes: false }).pj.simples, 3225);
});
