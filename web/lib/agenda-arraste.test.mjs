import test from "node:test";
import assert from "node:assert/strict";
import {
  horasDaGrade,
  horaDaSessao,
  horarioNaHora,
  podeArrastar,
  validarRemarcacao,
  ajusteDaSerie,
} from "./agenda-arraste.js";
import { calcularProximaData } from "./recorrencia-datas.js";

test("horaDaSessao lê a hora cheia e devolve null sem horário", () => {
  assert.equal(horaDaSessao("08:00:00"), 8);
  assert.equal(horaDaSessao("21:45"), 21);
  assert.equal(horaDaSessao(null), null);
});

test("horasDaGrade vai de 7 a 21 quando as sessões cabem nesse intervalo", () => {
  const horas = horasDaGrade([{ horario: "10:00:00" }, { horario: null }]);
  assert.equal(horas[0], 7);
  assert.equal(horas.at(-1), 21);
  assert.equal(horas.length, 15);
});

test("horasDaGrade estica para sessões fora do intervalo padrão", () => {
  const horas = horasDaGrade([{ horario: "06:30:00" }, { horario: "23:00:00" }]);
  assert.equal(horas[0], 6);
  assert.equal(horas.at(-1), 23);
});

test("horarioNaHora troca a hora e preserva os minutos", () => {
  assert.equal(horarioNaHora("10:30:00", 14), "14:30");
  assert.equal(horarioNaHora("10:00", 7), "07:00");
  assert.equal(horarioNaHora(null, 9), "09:00");
});

test("podeArrastar bloqueia sessão realizada ou cancelada", () => {
  assert.equal(podeArrastar({ realizado: false, status: "Marcada" }), true);
  assert.equal(podeArrastar({ realizado: false, status: null }), true);
  assert.equal(podeArrastar({ realizado: true, status: "Realizada" }), false);
  assert.equal(podeArrastar({ realizado: false, status: "Realizada" }), false);
  assert.equal(podeArrastar({ realizado: false, status: "Cancelada" }), false);
  // o agente de WhatsApp grava em minúsculas
  assert.equal(podeArrastar({ realizado: false, status: "cancelada" }), false);
});

test("validarRemarcacao aceita data e horário válidos", () => {
  assert.equal(validarRemarcacao({ data: "2027-03-09", horario: "14:30" }), null);
  assert.equal(validarRemarcacao({ data: "2027-03-09", horario: "14:30:00" }), null);
});

test("validarRemarcacao recusa data inexistente, vazia ou mal formada", () => {
  assert.match(validarRemarcacao({ data: "2027-02-30", horario: "10:00" }), /data/i);
  assert.match(validarRemarcacao({ data: "", horario: "10:00" }), /data/i);
  assert.match(validarRemarcacao({ data: "09/03/2027", horario: "10:00" }), /data/i);
});

test("validarRemarcacao recusa horário inválido", () => {
  assert.match(validarRemarcacao({ data: "2027-03-09", horario: "24:00" }), /horário/i);
  assert.match(validarRemarcacao({ data: "2027-03-09", horario: "" }), /horário/i);
});

test("ajusteDaSerie desloca o cursor de geração junto com as sessões", () => {
  const semanal = (de, para, novoHorario, geradoAte) =>
    ajusteDaSerie({ frequencia: "Semanal", de, para, novoHorario, geradoAte });
  assert.deepEqual(semanal("2027-03-09", "2027-03-11", "10:00", "2027-03-30"), {
    horario: "10:00",
    gerado_ate: "2027-04-01",
  });
  assert.deepEqual(semanal("2027-03-02", "2027-03-01", "15:00", "2027-03-01"), {
    horario: "15:00",
    gerado_ate: "2027-02-28",
  });
});

// As sessões futuras recebem o horário da sessão remarcada mesmo quando só o
// dia mudou; a série precisa gravar o mesmo, senão as próximas geradas divergem.
test("ajusteDaSerie grava o horário e não mexe no cursor quando o dia não muda", () => {
  const ajuste = ajusteDaSerie({
    frequencia: "Mensal",
    de: "2027-01-29",
    para: "2027-01-29",
    novoHorario: "15:00",
    geradoAte: "2027-02-28",
  });
  assert.deepEqual(ajuste, { horario: "15:00" });
});

// data_inicio guarda o dia da série mensal; sem atualizá-la, um mês curto
// devolveria a série ao dia antigo.
test("ajusteDaSerie mensal passa a série para o novo dia", () => {
  const ajuste = ajusteDaSerie({
    frequencia: "Mensal",
    de: "2026-12-31",
    para: "2026-12-29",
    novoHorario: "12:00",
    geradoAte: "2027-02-28",
  });
  assert.deepEqual(ajuste, { horario: "12:00", gerado_ate: "2027-02-28", data_inicio: "2026-12-29" });
  assert.equal(calcularProximaData(ajuste.gerado_ate, "Mensal", ajuste.data_inicio), "2027-03-29");
});
