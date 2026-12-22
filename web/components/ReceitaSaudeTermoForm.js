"use client";

import { useActionState } from "react";
import { TERMO_VERSAO } from "@/lib/receita-saude/constantes";
import { TERMO_ITENS, TERMO_TITULO } from "@/lib/receita-saude/termo";

const estadoInicial = {};

// Termo de autorização com aceite. O aceite vale para a versão mostrada (campo `versao`): se o termo
// for atualizado antes de o profissional enviar, a ação recusa e pede para recarregar.
export default function ReceitaSaudeTermoForm({ estado, action }) {
  const [state, formAction, pending] = useActionState(action, estadoInicial);

  return (
    <form action={formAction} className="card p-6 space-y-3">
      <p className="text-sm font-semibold text-navy">{TERMO_TITULO}</p>

      <div
        role="region"
        aria-label="Texto do termo de autorização"
        tabIndex={0}
        className="max-h-72 space-y-3 overflow-y-auto rounded-lg border border-border p-4 text-sm text-navy"
      >
        {TERMO_ITENS.map((item) => (
          <p key={item.chave}>
            <span className="font-semibold">{item.titulo}.</span> {item.texto}
          </p>
        ))}
      </div>
      <p className="text-xs text-muted">Versão do termo: {TERMO_VERSAO}</p>

      {estado.termoAceito ? (
        <p role="status" className="text-sm text-green-700">
          Termo aceito{estado.aceiteEm ? ` em ${estado.aceiteEm}` : ""}.
        </p>
      ) : (
        <>
          {estado.termoDesatualizado && (
            <p className="text-sm text-yellow-800 bg-yellow-50 border border-yellow-200 rounded-lg px-3 py-2">
              O termo foi atualizado desde o seu último aceite. Leia a nova versão e aceite de novo.
            </p>
          )}
          <input type="hidden" name="versao" value={TERMO_VERSAO} />
          <label className="flex items-start gap-2 text-sm text-navy">
            <input type="checkbox" name="aceito" required className="mt-0.5 h-4 w-4" />
            Li e aceito o termo de autorização.
          </label>
          <button type="submit" disabled={pending} className="btn-outline">
            {pending ? "Registrando..." : "Aceitar o termo"}
          </button>
        </>
      )}

      {state?.error && (
        <p role="alert" className="text-sm text-red-600">
          {state.error}
        </p>
      )}
      {state?.mensagem && (
        <p role="status" className="text-sm text-green-700">
          {state.mensagem}
        </p>
      )}
    </form>
  );
}
