"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { listarNomes, planoDeCobrancasDoMes } from "@/lib/cobranca";
import { formatarMoeda } from "@/lib/formatar-moeda";

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

// Gera de uma vez as cobranças da competência. O botão diz quantas e o total,
// para a conferência acontecer antes do único clique. "Desfazer" cancela o lote
// recém-gerado, enquanto a tela não for recarregada.
export default function GerarTodasCobrancas({
  action,
  desfazer,
  mes,
  rotuloMes,
  pacientes,
  hoje,
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const [desfeito, desfazerAction, desfazendo] = useActionState(desfazer, null);
  const lote = (state?.ids ?? []).join(",");
  // A previa usa a mesma regra do servidor, que recalcula tudo ao gerar.
  const [escolhas, setEscolhas] = useState({});
  const [separados, setSeparados] = useState([]);
  const plano = planoDeCobrancasDoMes(pacientes, hoje, { escolhas, separados });
  const { qtdSessoes, total, qtdFuturas, deFora, conjuntas, comEscolha } = plano;
  const qtdCobrancas = plano.cobrancas.length;
  const jaDesfez = lote !== "" && desfeito?.lote === lote;

  if (qtdCobrancas === 0 && deFora.length === 0 && !state) return null;

  return (
    <div data-gerar-todas className="card space-y-2 px-4 py-3 text-sm">
      <h2 className="font-bold text-navy">Gerar todas as cobranças de {rotuloMes}</h2>

      {qtdCobrancas > 0 && (
        <p className="text-muted">
          Uma cobrança por paciente, com {plural(qtdSessoes, "sessão pendente", "sessões pendentes")} e o documento do
          cadastro de quem paga. Para escolher sessões ou documento, use a lista abaixo.
        </p>
      )}
      {qtdFuturas > 0 && (
        <p className="font-semibold text-yellow-700">
          Inclui {plural(qtdFuturas, "sessão que ainda não aconteceu", "sessões que ainda não aconteceram")}.
        </p>
      )}
      {deFora.length > 0 && (
        <div>
          <p className="font-semibold text-navy">Ficam de fora:</p>
          <ul className="list-disc pl-5">
            {deFora.map((p) => (
              <li key={p.id}>
                {p.nome}: {p.motivo}
              </li>
            ))}
          </ul>
        </div>
      )}

      {(qtdCobrancas > 0 || comEscolha.length > 0) && (
        <form action={formAction} className="space-y-3">
          <input type="hidden" name="mes" value={mes} />

          {comEscolha.map((p) => {
            const pagador = p.responsaveis.find((r) => r.id === p.responsavelId);
            return (
              <div key={p.id} className="flex flex-wrap items-center gap-3">
                <label htmlFor={`responsavel_${p.id}`} className="font-semibold text-navy">
                  Quem paga por {p.nome}?
                </label>
                <select
                  id={`responsavel_${p.id}`}
                  name={`responsavel_${p.id}`}
                  value={p.responsavelId ?? ""}
                  onChange={(e) => setEscolhas((a) => ({ ...a, [p.id]: e.target.value }))}
                  className="field mt-0 sm:max-w-72"
                >
                  <option value="" disabled>
                    Escolha...
                  </option>
                  {p.responsaveis.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.nome}
                      {r.eh_proprio ? " (o próprio paciente)" : ""}
                      {r.principal ? " (principal)" : ""}
                    </option>
                  ))}
                </select>
                {pagador && !pagador.principal && (
                  <label className="flex items-center gap-2">
                    <input type="checkbox" name={`salvar_${p.id}`} value="sim" className="h-4 w-4" />
                    Guardar como principal
                  </label>
                )}
              </div>
            );
          })}

          {conjuntas.map((c) => (
            <fieldset key={c.responsavelId} className="space-y-1 border-l-4 border-l-yellow-500 pl-3">
              <legend className="sr-only">Cobrança de {c.pagador}</legend>
              <p className="font-semibold text-navy">
                {listarNomes(c.nomes)}: quem paga é {c.pagador}
              </p>
              <div className="flex flex-wrap gap-4">
                {[
                  { separar: false, rotulo: "Uma cobrança só" },
                  { separar: true, rotulo: "Uma por paciente" },
                ].map(({ separar, rotulo }) => (
                  <label key={rotulo} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name={`separar_${c.responsavelId}`}
                      value={separar ? "sim" : "nao"}
                      checked={c.separada === separar}
                      onChange={() =>
                        setSeparados((a) => {
                          const outros = a.filter((id) => id !== c.responsavelId);
                          return separar ? [...outros, c.responsavelId] : outros;
                        })
                      }
                    />
                    {rotulo}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}

          {qtdCobrancas > 0 && (
            <button type="submit" disabled={pending || desfazendo} className="btn-primary disabled:opacity-50">
              {pending ? "Gerando..." : `Gerar ${plural(qtdCobrancas, "cobrança", "cobranças")} · ${formatarMoeda(total)}`}
            </button>
          )}
        </form>
      )}

      {state?.error && <p className="text-red-600">{state.error}</p>}
      {state?.criadas > 0 && !jaDesfez && (
        <form action={desfazerAction} className="flex flex-wrap items-center gap-3">
          {state.ids.map((id) => (
            <input key={id} type="hidden" name="cobranca_id" value={id} />
          ))}
          <p className="font-semibold text-navy">
            {plural(state.criadas, "cobrança criada", "cobranças criadas")}.{" "}
            <Link href={`/cobrancas?mes=${mes}`} className="link">
              Ver cobranças
            </Link>
          </p>
          <button type="submit" disabled={desfazendo || pending} className="btn-outline disabled:opacity-50">
            {desfazendo ? "Desfazendo..." : "Desfazer"}
          </button>
        </form>
      )}
      {desfeito?.error && <p className="text-red-600">{desfeito.error}</p>}
      {jaDesfez && desfeito.desfeitas > 0 && (
        <p className="font-semibold text-navy">
          {plural(desfeito.desfeitas, "cobrança desfeita", "cobranças desfeitas")}. Na lista, aparecem como canceladas.
        </p>
      )}
      {jaDesfez && desfeito.falhas.length > 0 && (
        <div className="text-red-600">
          <p className="font-semibold">Não foi possível desfazer:</p>
          <ul className="list-disc pl-5">
            {desfeito.falhas.map((f) => (
              <li key={f.id}>
                Cobrança #{f.id}: {f.error}
              </li>
            ))}
          </ul>
        </div>
      )}
      {state?.avisos?.map((a) => (
        <p key={a} className="text-yellow-700">{a}</p>
      ))}
      {state?.falhas?.length > 0 && (
        <div className="text-red-600">
          <p className="font-semibold">Não foi possível criar para:</p>
          <ul className="list-disc pl-5">
            {state.falhas.map((f) => (
              <li key={f.pacienteId}>
                {f.nome}: {f.error}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
