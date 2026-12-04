"use client";

import { Fragment, useRef, useState } from "react";
import Link from "next/link";
import { diaDaSemanaAbreviado, hojeISO } from "@/lib/periodo-agenda";
import { horaDaSessao, horasDaGrade, horarioNaHora, podeArrastar } from "@/lib/agenda-arraste";
import { formatarMoeda } from "@/lib/formatar-moeda";
import RemarcarSessaoDialog from "@/components/RemarcarSessaoDialog";

function corCartao(status) {
  if (status === "Realizada") return "border-l-green-600 bg-green-50";
  if (status === "Cancelada") return "border-l-border bg-background text-muted line-through";
  return "border-l-primary bg-primary/10";
}

function Cartao({ sessao, href, className = "", ...props }) {
  return (
    <Link
      href={href}
      className={`block rounded-lg border-l-4 px-2 py-1.5 text-xs shadow-sm ${corCartao(sessao.status)} ${className}`}
      {...props}
    >
      {/* Valor na linha do horário: o cartão não cresce e a grade fica compacta. */}
      <p className="flex items-baseline justify-between gap-2">
        <span className="font-bold">{sessao.horario?.slice(0, 5)}</span>
        <span className="text-muted tabular-nums">{formatarMoeda(sessao.valor)}</span>
      </p>
      <p className="font-semibold truncate">{sessao.paciente_nome}</p>
      <p className="text-muted truncate">{sessao.tipo_sessao}</p>
    </Link>
  );
}

const rotuloDia = (d) => `${diaDaSemanaAbreviado(d).toUpperCase()} · ${d.slice(8, 10)}/${d.slice(5, 7)}`;

export default function AgendaGrade({ dias, sessoes, visao, data }) {
  const hoje = hojeISO();
  const voltarPara = encodeURIComponent(`/agenda?visao=${visao}&data=${data}`);
  const linkEditar = (s) => `/sessoes/${s.id}/editar?voltarPara=${voltarPara}`;

  // O ref guarda a sessão arrastada já no mesmo evento; o estado é só o visual.
  const arrastadaRef = useRef(null);
  const [arrastandoId, setArrastandoId] = useState(null);
  const [alvo, setAlvo] = useState(null);
  const [remarcacao, setRemarcacao] = useState(null);

  const porDia = Object.fromEntries(dias.map((d) => [d, []]));
  for (const s of sessoes) {
    porDia[s.data]?.push(s);
  }
  const horas = horasDaGrade(sessoes);
  // null = linha "sem horário", que só aparece se houver sessão assim.
  const linhas = sessoes.some((s) => !s.horario) ? [null, ...horas] : horas;

  function iniciarArraste(event, sessao) {
    // Sem o clearData, o navegador arrasta a URL do link junto.
    event.dataTransfer.clearData();
    event.dataTransfer.setData("text/plain", String(sessao.id));
    event.dataTransfer.effectAllowed = "move";
    arrastadaRef.current = sessao;
    setArrastandoId(sessao.id);
  }

  function encerrarArraste() {
    arrastadaRef.current = null;
    setArrastandoId(null);
    setAlvo(null);
  }

  function passarSobre(event, chave) {
    if (!arrastadaRef.current) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setAlvo(chave);
  }

  function soltar(event, dia, hora) {
    const sessao = arrastadaRef.current;
    if (!sessao) return;
    event.preventDefault();
    encerrarArraste();
    if (sessao.data === dia && horaDaSessao(sessao.horario) === hora) return;
    setRemarcacao({ sessao, data: dia, horario: horarioNaHora(sessao.horario, hora) });
  }

  return (
    <>
      {/* Celular: lista por dia, sem arrastar (a grade por hora não cabe). */}
      <div data-lista className="flex flex-col gap-3 sm:hidden">
        {dias.map((d) => (
          <div key={d} className="w-full">
            <div
              className={`text-center text-sm font-bold py-2 rounded-t-xl border border-b-0 border-border ${
                d === hoje ? "bg-primary text-white" : "bg-white text-navy"
              }`}
            >
              {rotuloDia(d)}
            </div>
            <div className="border border-border rounded-b-xl bg-background/50 p-2 space-y-2">
              {porDia[d].length === 0 ? (
                <p className="text-xs text-muted text-center py-3">—</p>
              ) : (
                porDia[d].map((s) => <Cartao key={s.id} sessao={s} href={linkEditar(s)} />)
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="hidden space-y-2 sm:block">
        <p className="text-xs text-muted">Arraste um atendimento para outro dia ou horário.</p>
        <div data-grade className="overflow-x-auto pb-2">
          <div
            className="grid w-max gap-x-2"
            style={{ gridTemplateColumns: `3rem repeat(${dias.length}, 12rem)` }}
          >
            <div className="sticky left-0 z-10 bg-background" />
            {dias.map((d) => (
              <div
                key={d}
                className={`text-center text-sm font-bold py-2 rounded-t-xl border border-border ${
                  d === hoje ? "bg-primary text-white" : "bg-white text-navy"
                }`}
              >
                {rotuloDia(d)}
              </div>
            ))}

            {linhas.map((hora, indice) => (
              <Fragment key={hora ?? "sem-horario"}>
                <div className="sticky left-0 z-10 bg-background pr-1 pt-1 text-right text-xs text-muted tabular-nums">
                  {hora === null ? "—" : `${String(hora).padStart(2, "0")}:00`}
                </div>
                {dias.map((d) => {
                  const chave = `${d}|${hora}`;
                  return (
                    <div
                      key={d}
                      data-dia={d}
                      data-hora={hora ?? ""}
                      onDragOver={hora === null ? undefined : (e) => passarSobre(e, chave)}
                      onDrop={hora === null ? undefined : (e) => soltar(e, d, hora)}
                      className={`min-h-[3.75rem] min-w-0 space-y-1 border-x border-b border-border p-1 ${
                        indice === linhas.length - 1 ? "rounded-b-xl" : ""
                      } ${alvo === chave ? "bg-primary/20" : "bg-white/60"}`}
                    >
                      {porDia[d]
                        .filter((s) => horaDaSessao(s.horario) === hora)
                        .map((s) => {
                          const arrastavel = podeArrastar(s);
                          return (
                            <Cartao
                              key={s.id}
                              sessao={s}
                              href={linkEditar(s)}
                              data-sessao={s.id}
                              draggable={arrastavel}
                              onDragStart={arrastavel ? (e) => iniciarArraste(e, s) : undefined}
                              onDragEnd={arrastavel ? encerrarArraste : undefined}
                              className={`${arrastavel ? "cursor-grab active:cursor-grabbing" : ""} ${
                                arrastandoId === s.id ? "opacity-50" : ""
                              }`}
                            />
                          );
                        })}
                    </div>
                  );
                })}
              </Fragment>
            ))}
          </div>
        </div>
      </div>

      {remarcacao && (
        <RemarcarSessaoDialog
          sessao={remarcacao.sessao}
          dataInicial={remarcacao.data}
          horarioInicial={remarcacao.horario}
          onFechar={() => setRemarcacao(null)}
        />
      )}
    </>
  );
}
