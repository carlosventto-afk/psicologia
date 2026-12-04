import Link from "next/link";
import { listarSessoesDeHojeEmDiante } from "@/lib/data/sessoes";
import { garantirRecorrenciasEstendidas } from "@/lib/recorrencia";
import { agruparConflitos, fimDaSessao } from "@/lib/agenda-conflitos";

const DIAS = ["Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"];
const diaEMes = (data) => `${data.slice(8, 10)}/${data.slice(5, 7)}`;

export default async function PaginaConflitos() {
  await garantirRecorrenciasEstendidas();
  const grupos = agruparConflitos(await listarSessoesDeHojeEmDiante());

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="page-title">Atendimentos em conflito</h1>
        <Link href="/agenda" className="btn-outline">
          Voltar para a Agenda
        </Link>
      </div>

      {grupos.length === 0 ? (
        <p className="empty-state">Nenhum horário em conflito de hoje em diante.</p>
      ) : (
        <>
          <p className="text-sm text-muted">
            Horários sobrepostos de hoje em diante. Cada quadro reúne um conflito que se repete; escolha uma data para
            abrir o dia na Agenda e remarcar ou cancelar.
          </p>
          <div className="space-y-3">
            {grupos.map((g) => (
              <section key={g.chave} data-conflito className="card space-y-2 px-4 py-3 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="font-bold text-navy">
                    {DIAS[g.diaDaSemana]}, {g.horario}
                  </h2>
                  <span className="text-muted">
                    {g.datas.length} data{g.datas.length === 1 ? "" : "s"}
                  </span>
                </div>

                <ul className="space-y-1">
                  {g.sessoes.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-baseline gap-x-3">
                      <span className="text-muted tabular-nums">
                        {s.horario.slice(0, 5)}–{fimDaSessao(s.horario, s.duracao_min)}
                      </span>
                      <span className="font-semibold text-navy">{s.paciente_nome}</span>
                      <span className="text-muted">{s.tipo_sessao}</span>
                    </li>
                  ))}
                </ul>

                {g.mesmoPaciente && (
                  <p className="text-xs text-red-600">
                    Mesmo paciente mais de uma vez no mesmo horário: pode ser uma recorrência criada em duplicidade.
                  </p>
                )}

                <div className="flex flex-wrap gap-2">
                  {g.datas.map((data) => (
                    <Link
                      key={data}
                      href={`/agenda?visao=dia&data=${data}`}
                      className="rounded-full border border-border px-2.5 py-0.5 text-xs font-semibold text-navy tabular-nums hover:border-primary"
                    >
                      {diaEMes(data)}
                    </Link>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
