"use client";

import Link from "next/link";
import { useActionState } from "react";
import { formatarMoeda } from "@/lib/formatar-moeda";

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

// Gera de uma vez as cobranças da competência. O botão diz quantas e o total,
// para a conferência acontecer antes do único clique.
export default function GerarTodasCobrancas({
  action,
  mes,
  rotuloMes,
  qtdCobrancas,
  qtdSessoes,
  total,
  qtdFuturas,
  deFora,
}) {
  const [state, formAction, pending] = useActionState(action, null);

  if (qtdCobrancas === 0 && deFora.length === 0 && !state) return null;

  return (
    <form action={formAction} data-gerar-todas className="card space-y-2 px-4 py-3 text-sm">
      <input type="hidden" name="mes" value={mes} />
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
        <button type="submit" disabled={pending} className="btn-primary disabled:opacity-50">
          {pending ? "Gerando..." : `Gerar ${plural(qtdCobrancas, "cobrança", "cobranças")} · ${formatarMoeda(total)}`}
        </button>
      )}

      {state?.error && <p className="text-red-600">{state.error}</p>}
      {state?.criadas > 0 && (
        <p className="font-semibold text-navy">
          {plural(state.criadas, "cobrança criada", "cobranças criadas")}.{" "}
          <Link href={`/cobrancas?mes=${mes}`} className="link">
            Ver cobranças
          </Link>
        </p>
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
    </form>
  );
}
