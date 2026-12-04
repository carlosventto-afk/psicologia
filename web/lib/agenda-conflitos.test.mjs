// Rodar com: node --test "lib/**/*.test.mjs"
import test from "node:test";
import assert from "node:assert/strict";
import { agruparConflitos, fimDaSessao } from "./agenda-conflitos.js";

let proximoId = 1;
const sessao = (data, horario, paciente_id, extra = {}) => ({
  id: proximoId++,
  data,
  horario,
  paciente_id,
  duracao_min: 50,
  status: "Marcada",
  ...extra,
});
const resumo = (grupos) =>
  grupos.map((g) => ({ pacientes: g.sessoes.map((s) => s.paciente_id), datas: g.datas, mesmoPaciente: g.mesmoPaciente }));

test("fim da sessão soma a duração, com 50 minutos quando não há", () => {
  assert.equal(fimDaSessao("09:00:00", 50), "09:50");
  assert.equal(fimDaSessao("09:30", 90), "11:00");
  assert.equal(fimDaSessao("09:00", null), "09:50");
});

test("dois atendimentos no mesmo horário são um conflito", () => {
  const grupos = agruparConflitos([sessao("2027-03-15", "09:00", 1), sessao("2027-03-15", "09:00", 2)]);
  assert.deepEqual(resumo(grupos), [{ pacientes: [1, 2], datas: ["2027-03-15"], mesmoPaciente: false }]);
});

test("sobreposição parcial conta; um começar quando o outro termina não", () => {
  assert.equal(agruparConflitos([sessao("2027-03-15", "09:00", 1), sessao("2027-03-15", "09:30", 2)]).length, 1);
  assert.equal(agruparConflitos([sessao("2027-03-15", "09:00", 1), sessao("2027-03-15", "09:50", 2)]).length, 0);
});

test("cancelada, sem horário e dias diferentes não geram conflito", () => {
  const grupos = agruparConflitos([
    sessao("2027-03-15", "09:00", 1),
    sessao("2027-03-15", "09:00", 2, { status: "Cancelada" }),
    sessao("2027-03-15", null, 3),
    sessao("2027-03-16", "09:00", 4),
  ]);
  assert.deepEqual(grupos, []);
});

test("sessão sem status entra na conta", () => {
  const grupos = agruparConflitos([sessao("2027-03-15", "09:00", 1, { status: null }), sessao("2027-03-15", "09:00", 2)]);
  assert.equal(grupos.length, 1);
});

test("três sobrepostos em cadeia formam um conflito só", () => {
  const grupos = agruparConflitos([
    sessao("2027-03-15", "10:00", 3),
    sessao("2027-03-15", "09:00", 1),
    sessao("2027-03-15", "09:30", 2),
  ]);
  assert.deepEqual(resumo(grupos)[0].pacientes, [1, 2, 3]);
  assert.equal(grupos.length, 1);
});

test("a mesma combinação toda semana vira um grupo com as datas em ordem", () => {
  const grupos = agruparConflitos([
    sessao("2027-03-22", "09:00", 2),
    sessao("2027-03-22", "09:00", 1),
    sessao("2027-03-15", "09:00", 1),
    sessao("2027-03-15", "09:00", 2),
  ]);
  assert.deepEqual(resumo(grupos), [{ pacientes: [1, 2], datas: ["2027-03-15", "2027-03-22"], mesmoPaciente: false }]);
});

test("outro dia da semana, outro horário ou outro paciente é outro grupo", () => {
  const grupos = agruparConflitos([
    sessao("2027-03-15", "09:00", 1),
    sessao("2027-03-15", "09:00", 2),
    sessao("2027-03-16", "09:00", 1),
    sessao("2027-03-16", "09:00", 2),
    sessao("2027-03-22", "11:00", 1),
    sessao("2027-03-22", "11:00", 2),
    sessao("2027-03-29", "09:00", 1),
    sessao("2027-03-29", "09:00", 3),
  ]);
  assert.equal(grupos.length, 4);
  // Ordenados pela primeira data em que o conflito acontece.
  assert.deepEqual(grupos.map((g) => g.datas[0]), ["2027-03-15", "2027-03-16", "2027-03-22", "2027-03-29"]);
});

test("o mesmo paciente duas vezes no mesmo horário é marcado", () => {
  const grupos = agruparConflitos([sessao("2027-03-15", "09:00", 7), sessao("2027-03-15", "09:00", 7)]);
  assert.equal(grupos[0].mesmoPaciente, true);
});
