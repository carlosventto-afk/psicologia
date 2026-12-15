"use client";

import { useState, useTransition } from "react";
import { alterarTipoDocumento } from "@/lib/actions/cobrancas";
import { ROTULOS_DOCUMENTO } from "@/components/SituacaoCobrancaBadge";

export default function AlterarDocumentoSelect({ cobrancaId, valorAtual }) {
  const [erro, setErro] = useState(null);
  const [pending, startTransition] = useTransition();

  function handleChange(e) {
    const novoTipo = e.target.value;
    setErro(null);
    startTransition(async () => {
      const r = await alterarTipoDocumento(cobrancaId, novoTipo);
      if (r?.error) setErro(r.error);
    });
  }

  return (
    <div className="flex items-center gap-2">
      <span className="font-semibold text-navy">Documento:</span>
      <select
        value={valorAtual}
        onChange={handleChange}
        disabled={pending}
        className="field py-0.5 text-sm"
      >
        {Object.entries(ROTULOS_DOCUMENTO).map(([valor, rotulo]) => (
          <option key={valor} value={valor}>
            {rotulo}
          </option>
        ))}
      </select>
      {pending && <span className="text-xs text-muted">Salvando...</span>}
      {erro && <span className="text-xs text-red-600">{erro}</span>}
    </div>
  );
}
