"use client";

import { useActionState, useState } from "react";
import { registrarCienciaManual } from "@/lib/actions/ciencia-privacidade";

const estadoInicial = {};

export default function CienciaPrivacidadePaciente({ pacienteId, rotuloStatus, detalhe, corStatus }) {
  const acao = registrarCienciaManual.bind(null, pacienteId);
  const [state, formAction, pending] = useActionState(acao, estadoInicial);
  const [aberto, setAberto] = useState(false);
  const [responsavel, setResponsavel] = useState(false);

  return (
    <div className="space-y-2">
      <h2 className="text-lg font-bold text-navy">Privacidade (LGPD)</h2>
      <p className="text-sm">
        <span className={`font-semibold ${corStatus}`}>{rotuloStatus}</span>
        {detalhe && <span className="text-muted"> — {detalhe}</span>}
      </p>

      {!aberto ? (
        <button type="button" onClick={() => setAberto(true)} className="link text-sm">
          Registrar ciência (colhida em sessão)
        </button>
      ) : (
        <form action={formAction} className="card p-4 space-y-3 text-sm">
          <p className="text-muted">
            Registre apenas se o paciente (ou responsável) foi informado da Política de Privacidade e concordou em estar ciente.
          </p>
          <label className="flex items-center gap-2">
            <input type="radio" name="declarante" value="proprio" checked={!responsavel} onChange={() => setResponsavel(false)} />
            O próprio paciente
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="declarante" value="responsavel" checked={responsavel} onChange={() => setResponsavel(true)} />
            Responsável legal
          </label>
          {responsavel && (
            <div>
              <label htmlFor="nome_declarante" className="block font-semibold text-navy">Nome do responsável legal</label>
              <input id="nome_declarante" name="nome_declarante" type="text" required className="field" />
            </div>
          )}
          {state?.error && <p className="text-red-600">{state.error}</p>}
          <div className="flex gap-3">
            <button type="submit" disabled={pending} className="btn-primary disabled:opacity-50">
              {pending ? "Registrando..." : "Registrar ciência"}
            </button>
            <button type="button" onClick={() => setAberto(false)} className="link">Cancelar</button>
          </div>
        </form>
      )}
    </div>
  );
}
