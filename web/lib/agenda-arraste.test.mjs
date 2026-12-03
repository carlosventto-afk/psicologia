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
  assert.deepEqual(
    ajusteDaSerie({ deltaDias: 2, horarioMudou: false, novoHorario: "10:00", geradoAte: "2027-03-30" }),
    { gerado_ate: "2027-04-01" }
  );
  assert.deepEqual(
    ajusteDaSerie({ deltaDias: -1, horarioMudou: true, novoHorario: "15:00", geradoAte: "2027-03-01" }),
    { gerado_ate: "2027-02-28", horario: "15:00" }
  );
});

test("ajusteDaSerie troca só o horário quando o dia não muda", () => {
  assert.deepEqual(
    ajusteDaSerie({ deltaDias: 0, horarioMudou: true, novoHorario: "15:00", geradoAte: "2027-03-30" }),
    { horario: "15:00" }
  );
});

test("ajusteDaSerie não devolve nada quando nada mudou", () => {
  assert.equal(
    ajusteDaSerie({ deltaDias: 0, horarioMudou: false, novoHorario: "10:00", geradoAte: "2027-03-30" }),
    null
  );
});
