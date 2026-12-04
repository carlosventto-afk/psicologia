// Atendimentos que se sobrepõem na Agenda. Módulo puro, testado com `node --test`.

const DURACAO_PADRAO_MIN = 50;

const minutos = (horario) => Number(horario.slice(0, 2)) * 60 + Number(horario.slice(3, 5));
const inicioEFim = (s) => {
  const inicio = minutos(s.horario);
  return { inicio, fim: inicio + (s.duracao_min || DURACAO_PADRAO_MIN) };
};

export function fimDaSessao(horario, duracaoMin) {
  const { fim } = inicioEFim({ horario, duracao_min: duracaoMin });
  return `${String(Math.floor(fim / 60) % 24).padStart(2, "0")}:${String(fim % 60).padStart(2, "0")}`;
}

// Conjuntos de duas ou mais sessões do mesmo dia ligadas por sobreposição. Quem
// começa exatamente quando o outro termina não se sobrepõe.
function ocorrencias(sessoes) {
  const porDia = new Map();
  for (const s of sessoes) {
    if (s.status === "Cancelada" || !s.horario) continue;
    if (!porDia.has(s.data)) porDia.set(s.data, []);
    porDia.get(s.data).push(s);
  }

  const achados = [];
  for (const [data, doDia] of porDia) {
    doDia.sort((a, b) => minutos(a.horario) - minutos(b.horario) || a.paciente_id - b.paciente_id);
    let atual = [];
    let fimDoAtual = 0;
    const fechar = () => {
      if (atual.length > 1) achados.push({ data, sessoes: atual });
    };
    for (const s of doDia) {
      const { inicio, fim } = inicioEFim(s);
      if (atual.length > 0 && inicio < fimDoAtual) {
        atual.push(s);
        fimDoAtual = Math.max(fimDoAtual, fim);
      } else {
        fechar();
        atual = [s];
        fimDoAtual = fim;
      }
    }
    fechar();
  }
  return achados;
}

// Com séries semanais o mesmo conflito se repete por meses. Agrupa pela
// combinação (dia da semana + quem e a que horas) e guarda as datas.
export function agruparConflitos(sessoes) {
  const grupos = new Map();
  const emOrdem = ocorrencias(sessoes).sort(
    (a, b) => a.data.localeCompare(b.data) || minutos(a.sessoes[0].horario) - minutos(b.sessoes[0].horario),
  );
  for (const { data, sessoes: juntas } of emOrdem) {
    const diaDaSemana = new Date(`${data}T00:00:00Z`).getUTCDay();
    const quem = juntas.map((s) => `${s.paciente_id}@${s.horario.slice(0, 5)}`).sort();
    const chave = [diaDaSemana, ...quem].join("|");
    if (!grupos.has(chave)) {
      grupos.set(chave, {
        chave,
        diaDaSemana,
        horario: juntas[0].horario.slice(0, 5),
        sessoes: juntas,
        datas: [],
        mesmoPaciente: new Set(juntas.map((s) => s.paciente_id)).size < juntas.length,
      });
    }
    const grupo = grupos.get(chave);
    if (grupo.datas.at(-1) !== data) grupo.datas.push(data);
  }
  return [...grupos.values()];
}
