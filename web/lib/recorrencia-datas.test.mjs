import test from "node:test";
import assert from "node:assert/strict";
import { calcularProximaData, deslocarDataDaSerie } from "./recorrencia-datas.js";

// Aplica calcularProximaData em cadeia, como a geração de sessões faz.
function proximas(cursor, dataInicio, quantas) {
  const datas = [];
  let atual = cursor;
  for (let i = 0; i < quantas; i += 1) {
    atual = calcularProximaData(atual, "Mensal", dataInicio);
    datas.push(atual);
  }
  return datas;
}

test("semanal e quinzenal somam 7 e 14 dias", () => {
  assert.equal(calcularProximaData("2026-12-28", "Semanal", "2026-12-07"), "2027-01-04");
  assert.equal(calcularProximaData("2026-12-28", "Quinzenal", "2026-12-07"), "2027-01-11");
});

test("mensal mantém o dia, inclusive na virada do ano", () => {
  assert.deepEqual(proximas("2026-12-15", "2026-10-15", 2), ["2027-01-15", "2027-02-15"]);
});

test("mensal do dia 31 encurta no mês curto e volta ao 31 depois", () => {
  assert.deepEqual(proximas("2027-01-31", "2026-10-31", 4), [
    "2027-02-28",
    "2027-03-31",
    "2027-04-30",
    "2027-05-31",
  ]);
});

test("mensal do dia 29 volta ao 29 depois de fevereiro", () => {
  assert.equal(calcularProximaData("2027-02-28", "Mensal", "2026-08-29"), "2027-03-29");
});

test("mensal em ano bissexto usa 29 de fevereiro", () => {
  assert.deepEqual(proximas("2028-01-31", "2027-10-31", 2), ["2028-02-29", "2028-03-31"]);
});

test("série que já tinha descido para o 28 se recupera na próxima geração", () => {
  assert.equal(calcularProximaData("2027-03-28", "Mensal", "2026-08-29"), "2027-04-29");
});

test("cursor em outro dia (série remarcada) vale mais que a data de início", () => {
  assert.equal(calcularProximaData("2027-03-05", "Mensal", "2026-08-29"), "2027-04-05");
});

test("mensal que é mesmo do dia 28 continua no 28", () => {
  assert.equal(calcularProximaData("2027-02-28", "Mensal", "2026-11-28"), "2027-03-28");
});

test("sem data de início, segue o dia do cursor", () => {
  assert.equal(calcularProximaData("2027-02-28", "Mensal"), "2027-03-28");
});

test("remarcação semanal desloca a mesma quantidade de dias", () => {
  const troca = { frequencia: "Semanal", de: "2027-03-02", para: "2027-03-01" };
  assert.equal(deslocarDataDaSerie("2027-03-09", troca), "2027-03-08");
});

test("remarcação mensal leva cada data para o novo dia do próprio mês", () => {
  const troca = { frequencia: "Mensal", de: "2026-12-29", para: "2026-12-15" };
  assert.equal(deslocarDataDaSerie("2027-01-29", troca), "2027-01-15");
  assert.equal(deslocarDataDaSerie("2027-02-28", troca), "2027-02-15");
});

test("remarcação mensal que muda de mês anda os mesmos meses e respeita o fim do mês", () => {
  const troca = { frequencia: "Mensal", de: "2027-01-01", para: "2026-12-31" };
  assert.equal(deslocarDataDaSerie("2027-03-01", troca), "2027-02-28");
});

test("remarcação que não muda o dia deixa as datas como estão", () => {
  const troca = { frequencia: "Mensal", de: "2027-01-29", para: "2027-01-29" };
  assert.equal(deslocarDataDaSerie("2027-02-28", troca), "2027-02-28");
});
