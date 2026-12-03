// Regras puras do arrastar-e-soltar da Agenda e da remarcação de séries
// (sem banco e sem React, pra rodar com `node --test`).
import { deslocarDataDaSerie } from "./recorrencia-datas.js";

const PRIMEIRA_HORA_PADRAO = 7;
const ULTIMA_HORA_PADRAO = 21;

export function horaDaSessao(horario) {
  return horario ? Number(horario.slice(0, 2)) : null;
}

// Linhas da grade semanal: 7h às 21h, esticando quando há sessão fora disso.
export function horasDaGrade(sessoes) {
  const horas = sessoes.map((s) => horaDaSessao(s.horario)).filter((h) => h !== null);
  const primeira = Math.min(PRIMEIRA_HORA_PADRAO, ...horas);
  const ultima = Math.max(ULTIMA_HORA_PADRAO, ...horas);
  return Array.from({ length: ultima - primeira + 1 }, (_, i) => primeira + i);
}

// Horário sugerido ao soltar numa linha: a hora da linha com os minutos que a
// sessão já tinha (10:30 solto nas 14h vira 14:30).
export function horarioNaHora(horarioOriginal, hora) {
  const minutos = horarioOriginal ? horarioOriginal.slice(3, 5) : "00";
  return `${String(hora).padStart(2, "0")}:${minutos}`;
}

// Sessão realizada não pode ser alterada; cancelada não faz sentido mover.
export function podeArrastar(sessao) {
  const status = String(sessao.status ?? "").toLowerCase();
  return !sessao.realizado && status !== "realizada" && status !== "cancelada";
}

export function validarRemarcacao({ data, horario }) {
  const dia = new Date(`${data}T00:00:00Z`);
  const dataValida =
    /^\d{4}-\d{2}-\d{2}$/.test(data ?? "") && !Number.isNaN(dia.getTime()) && dia.toISOString().startsWith(data);
  if (!dataValida) return "Informe uma data válida.";
  if (!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(horario ?? "")) return "Informe um horário válido.";
  return null;
}

// O que muda no registro da Recorrencia quando a remarcação vale para "todas as
// futuras". gerado_ate é o cursor de onde saem as próximas sessões: sem
// deslocá-lo (e sem gravar o horário) a série volta para o dia e a hora antigos.
// Na mensal, data_inicio guarda o dia da série e precisa acompanhar.
export function ajusteDaSerie({ frequencia, de, para, novoHorario, geradoAte }) {
  const ajuste = { horario: novoHorario };
  if (de !== para) {
    ajuste.gerado_ate = deslocarDataDaSerie(geradoAte, { frequencia, de, para });
    if (frequencia === "Mensal") ajuste.data_inicio = para;
  }
  return ajuste;
}
