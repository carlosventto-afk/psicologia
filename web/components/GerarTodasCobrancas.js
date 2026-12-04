"use client";

import Link from "next/link";
import { useActionState } from "react";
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
  qtdCobrancas,
  qtdSessoes,
  total,
  qtdFuturas,
  deFora,
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const [desfeito, desfazerAction, desfazendo] = useActionState(desfazer, null);
  const lote = (state?.ids ?? []).join(",");
  const jaDesfez = lote !== "" && desfeito?.lote === lote;

  if (qtdCobrancas === 0 && deFora.length === 0 && !state) return null;

  return (
    <div data-gerar-todas className="card space-y-2 px-4 py-3 text-sm">
      <h2 className="font-bold text-navy">Gerar todas as cobranças de {rotuloMes}</h2>

      {qtdCobrancas > 0 && (
        <p className="text-muted">
          Uma cobrança por paciente, com {plural(qtdSessoes, "sessão pendente", "sessões pendentes")} e o documento do
          cadastro. Para escolher sessões, documento ou juntar pacientes, use a lista abaixo.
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

      {qtdCobrancas > 0 && (
        <form action={formAction}>
          <input type="hidden" name="mes" value={mes} />
          <button type="submit" disabled={pending || desfazendo} className="btn-primary disabled:opacity-50">
            {pending ? "Gerando..." : `Gerar ${plural(qtdCobrancas, "cobrança", "cobranças")} · ${formatarMoeda(total)}`}
          </button>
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
