"use client";

import { useState, useTransition } from "react";
import { remarcarSessao } from "@/lib/actions/sessoes";
import { diaDaSemanaAbreviado } from "@/lib/periodo-agenda";

// Confirmação do arrastar-e-soltar: nada é gravado sem passar por aqui, e o
// destino sugerido pode ser ajustado (a grade só conhece horas cheias).
export default function RemarcarSessaoDialog({ sessao, dataInicial, horarioInicial, onFechar }) {
  const [data, setData] = useState(dataInicial);
  const [horario, setHorario] = useState(horarioInicial);
  const [erro, setErro] = useState(null);
  const [pendente, iniciarTransicao] = useTransition();

  function remarcar(aplicarSerie) {
    setErro(null);
    iniciarTransicao(async () => {
      try {
        const resultado = await remarcarSessao(sessao.id, { data, horario, aplicarSerie });
        if (resultado?.error) setErro(resultado.error);
        else onFechar();
      } catch {
        setErro("Não foi possível remarcar. Recarregue a página e tente de novo.");
      }
    });
  }

  const diaAtual = `${diaDaSemanaAbreviado(sessao.data)} ${sessao.data.slice(8, 10)}/${sessao.data.slice(5, 7)}`;
  const emSerie = Boolean(sessao.recorrencia_id);

  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/30" onClick={pendente ? undefined : onFechar} aria-hidden="true" />
      <div className="relative flex min-h-full items-center justify-center p-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="remarcar_titulo"
          className="w-full max-w-sm rounded-xl bg-white p-6 shadow-xl space-y-4"
        >
          <div>
            <h2 id="remarcar_titulo" className="text-base font-semibold text-navy">
              Remarcar atendimento?
            </h2>
            <p className="text-sm text-muted mt-1">
              {sessao.paciente_nome} — marcado para {diaAtual} às {sessao.horario?.slice(0, 5)}.
              {emSerie && " Faz parte de uma série."}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm font-semibold text-navy">
              Novo dia
              <input id="remarcar_data" type="date" value={data} onChange={(e) => setData(e.target.value)} className="field" />
            </label>
            <label className="block text-sm font-semibold text-navy">
              Novo horário
              <input
                id="remarcar_horario"
                type="time"
                value={horario}
                onChange={(e) => setHorario(e.target.value)}
                className="field"
              />
            </label>
          </div>

          {erro && <p className="text-sm text-red-600">{erro}</p>}
          {pendente && <p className="text-sm text-muted">Salvando...</p>}

          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => remarcar(false)}
              disabled={pendente}
              className="btn-primary disabled:opacity-50"
            >
              {emSerie ? "Só esta sessão" : "Remarcar"}
            </button>
            {emSerie && (
              <button
                type="button"
                onClick={() => remarcar(true)}
                disabled={pendente}
                className="btn-outline disabled:opacity-50"
              >
                Esta e todas as futuras
              </button>
            )}
            <button type="button" onClick={onFechar} disabled={pendente} className="link disabled:opacity-50">
              Voltar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
