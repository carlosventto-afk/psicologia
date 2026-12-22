"use client";

import Link from "next/link";
import { useActionState } from "react";
import { PASSO_A_PASSO } from "@/lib/receita-saude/termo";

const estadoInicial = {};

// Itens que o próprio profissional declara. A ação só GRAVA a declaração e nunca a apaga: depois de
// registrada, a caixa aparece marcada e travada, com a data.
const DECLARAVEIS = ["procuracao", "duas_etapas"];

// Checklist para ativar a emissão automática, com o passo a passo de cada item e as declarações
// (procuração no e-CAC e verificação em duas etapas).
export default function ReceitaSaudeChecklist({ estado, action }) {
  const [state, formAction, pending] = useActionState(action, estadoInicial);
  const datas = { procuracao: estado.procuracaoEm, duas_etapas: estado.duasEtapasEm };
  const faltaDeclarar = estado.itens.some((i) => DECLARAVEIS.includes(i.chave) && !i.ok);

  return (
    <form action={formAction} className="card p-6 space-y-4">
      <div>
        <p className="text-sm font-semibold text-navy">Checklist para ativar</p>
        <p className="text-sm text-muted">
          {estado.cumpridos} de {estado.total} itens cumpridos.
        </p>
      </div>

      <ul className="space-y-4">
        {estado.itens.map((item) => {
          const guia = PASSO_A_PASSO[item.chave];
          const declaravel = DECLARAVEIS.includes(item.chave);
          return (
            <li key={item.chave} className="space-y-2">
              <p className="flex items-start gap-2 text-sm font-semibold text-navy">
                <span aria-hidden="true" className={item.ok ? "text-green-700" : "text-muted"}>
                  {item.ok ? "✓" : "○"}
                </span>
                <span>
                  {item.rotulo}
                  <span className="sr-only">{item.ok ? " (cumprido)" : " (pendente)"}</span>
                </span>
              </p>

              {guia && (
                <details open={!item.ok} className="pl-6 text-sm text-muted">
                  <summary className="cursor-pointer text-xs font-semibold text-navy">Passo a passo</summary>
                  <ol className="mt-1 list-decimal space-y-1 pl-5">
                    {guia.passos.map((passo) => (
                      <li key={passo}>{passo}</li>
                    ))}
                  </ol>
                  {guia.link && (
                    <Link href={guia.link.href} className="link mt-1 inline-block text-xs">
                      {guia.link.rotulo}
                    </Link>
                  )}
                </details>
              )}

              {declaravel && (
                <label key={`${item.chave}-${item.ok}`} className="flex items-start gap-2 pl-6 text-sm text-navy">
                  <input
                    type="checkbox"
                    name={item.chave}
                    defaultChecked={item.ok}
                    disabled={item.ok}
                    className="mt-0.5 h-4 w-4"
                  />
                  {item.ok
                    ? `Declarado${datas[item.chave] ? ` em ${datas[item.chave]}` : ""}`
                    : item.chave === "procuracao"
                      ? "Já concedi a procuração no e-CAC"
                      : "Já desativei a verificação em duas etapas"}
                </label>
              )}
            </li>
          );
        })}
      </ul>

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

      {faltaDeclarar && (
        <button type="submit" disabled={pending} className="btn-outline">
          {pending ? "Registrando..." : "Registrar declarações"}
        </button>
      )}
    </form>
  );
}
