"use client";

import { useActionState } from "react";

const estadoInicial = {};

// Saída do recurso para quem perdeu o acesso (plano rebaixado ou liberação retirada) mas ainda está
// no modo Emissão automática ou com o emissor ativado: nada prende o profissional nesse recurso.
export default function ReceitaSaudeSaida({ saida, acoes }) {
  const [stModo, voltar, voltando] = useActionState(acoes.alterarModo, estadoInicial);
  const [stEmissor, desativar, desativando] = useActionState(acoes.desativar, estadoInicial);

  if (!saida.modoRebots && !saida.emissorAtivado) return null;

  return (
    <div className="card p-6 space-y-3">
      <p className="text-sm font-semibold text-navy">Encerrar a emissão automática</p>
      <p className="text-xs text-muted">
        Você ainda pode voltar à exportação em arquivo e desativar o emissor, mesmo sem acesso ao recurso.
      </p>

      <div className="flex flex-wrap gap-3">
        {saida.modoRebots && (
          <form action={voltar}>
            <input type="hidden" name="modo" value="exportacao" />
            <button type="submit" disabled={voltando} className="btn-outline">
              {voltando ? "Voltando..." : "Voltar à exportação em arquivo"}
            </button>
          </form>
        )}
        {saida.emissorAtivado && (
          <form action={desativar}>
            <button type="submit" disabled={desativando} className="btn-outline">
              {desativando ? "Desativando..." : "Desativar emissor"}
            </button>
          </form>
        )}
      </div>

      {[stModo, stEmissor].map((retorno, i) => (
        <div key={i}>
          {retorno?.error && (
            <p role="alert" className="text-sm text-red-600">
              {retorno.error}
            </p>
          )}
          {retorno?.mensagem && (
            <p role="status" className="text-sm text-green-700">
              {retorno.mensagem}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
