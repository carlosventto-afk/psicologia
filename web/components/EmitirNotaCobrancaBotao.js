"use client";

import { useState, useTransition } from "react";
import { emitirNotaDaCobranca } from "@/lib/actions/nota-cobranca";
import { competenciaParaEnviar } from "@/lib/nota-fiscal";

// `rotulo`: "Emitir nota" ou "Tentar de novo" (decidido no servidor por rotuloBotaoNota).
// `competenciaPadrao`: competência que a regra automática usaria (vazia quando cada sessão tem a sua);
// campo vazio = regra automática. `hoje`: data máxima aceita (São Paulo).
export default function EmitirNotaCobrancaBotao({ cobrancaId, rotulo, competenciaPadrao = "", hoje }) {
  const [erro, setErro] = useState(null);
  const [competencia, setCompetencia] = useState(competenciaPadrao ?? "");
  const [pending, startTransition] = useTransition();

  function emitir() {
    setErro(null);
    startTransition(async () => {
      const r = await emitirNotaDaCobranca(cobrancaId, competenciaParaEnviar(competencia, competenciaPadrao));
      if (r?.error) setErro(r.error);
    });
  }

  return (
    <div>
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="competencia-nota" className="block text-sm font-semibold text-navy">
            Competência da nota
          </label>
          <input
            id="competencia-nota"
            type="date"
            value={competencia}
            max={hoje}
            onChange={(e) => setCompetencia(e.target.value)}
            disabled={pending}
            aria-describedby={`competencia-nota-dica${erro ? " competencia-nota-erro" : ""}`}
            className="field"
          />
        </div>
        <button type="button" onClick={emitir} disabled={pending} className="btn-primary disabled:opacity-50">
          {pending ? "Emitindo..." : rotulo}
        </button>
      </div>
      {!competencia && (
        <p id="competencia-nota-dica" className="mt-1 text-sm text-muted">
          {competenciaPadrao ? "Em branco: usa a regra automática" : "Cada sessão usa a data dela"}
        </p>
      )}
      {competencia && <span id="competencia-nota-dica" className="sr-only">Competência informada</span>}
      {erro && (
        <p id="competencia-nota-erro" role="alert" className="mt-1 text-sm text-red-600">
          {erro}
        </p>
      )}
    </div>
  );
}
