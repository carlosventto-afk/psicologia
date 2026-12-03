// Regras puras de data das recorrências (sem banco, pra rodar com `node --test`).
// Numa série mensal, o dia combinado é o de data_inicio.
import { diffDias, paraISO, somarDias } from "./periodo-agenda.js";

// O dia `dia` do mês `mes` (0 a 11; fora disso vira outro ano), limitado ao
// último dia que o mês tem.
function diaNoMes(ano, mes, dia) {
  const ultimoDia = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  return paraISO(new Date(Date.UTC(ano, mes, Math.min(dia, ultimoDia))));
}

const partes = (dataISO) => {
  const [ano, mes, dia] = dataISO.split("-").map(Number);
  return { ano, mes: mes - 1, dia };
};

export function calcularProximaData(dataISO, frequencia, dataInicioISO) {
  if (frequencia !== "Mensal") {
    return somarDias(dataISO, frequencia === "Quinzenal" ? 14 : 7);
  }

  const cursor = partes(dataISO);
  const diaDaSerie = dataInicioISO ? partes(dataInicioISO).dia : cursor.dia;
  // Um mês curto transforma 29, 30 ou 31 em 28, 29 ou 30. Voltar ao dia da
  // série evita que a redução se acumule. Cursor em qualquer outro dia é série
  // que foi remarcada, e aí vale o cursor.
  const encurtado = cursor.dia >= 28 && diaDaSerie > cursor.dia;
  return diaNoMes(cursor.ano, cursor.mes + 1, encurtado ? diaDaSerie : cursor.dia);
}

// Para onde vai uma data da série quando a sessão do dia `de` é remarcada para
// `para`. Semanal e quinzenal andam a mesma quantidade de dias; mensal passa
// para o novo dia do mês, andando os mesmos meses.
export function deslocarDataDaSerie(dataISO, { frequencia, de, para }) {
  if (de === para) return dataISO;
  if (frequencia !== "Mensal") return somarDias(dataISO, diffDias(de, para));

  const antes = partes(de);
  const depois = partes(para);
  const meses = (depois.ano - antes.ano) * 12 + (depois.mes - antes.mes);
  const data = partes(dataISO);
  return diaNoMes(data.ano, data.mes + meses, depois.dia);
}
