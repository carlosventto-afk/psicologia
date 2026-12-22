"use client";

import { useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { mesFiltroValido } from "@/lib/cobranca";
import { definirCompetencia } from "@/lib/actions/competencia";

// Barra "Competência": escolher o mês aplica na hora e fica lembrado nas outras
// telas. `mes` nulo = todos os meses; `permitirTodos={false}` esconde "Ver todos"
// (telas em que o mês é obrigatório). `resumo` é o texto "N itens em Mês/Ano".
export default function CompetenciaBar({ mes, permitirTodos = true, resumo }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pendente, iniciar] = useTransition();

  function aplicar(novo) {
    iniciar(async () => {
      await definirCompetencia(novo);
      // O ?mes= da URL vence o cookie; tira-o para a escolha valer.
      const params = new URLSearchParams(searchParams.toString());
      params.delete("mes");
      const resto = params.toString();
      router.replace(resto ? `${pathname}?${resto}` : pathname);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <label className="flex items-center gap-2 text-sm font-semibold text-navy">
        Competência
        <input
          key={mes ?? "todos"}
          type="month"
          aria-label="Competência"
          defaultValue={mes ?? ""}
          disabled={pendente}
          onChange={(e) => {
            const valido = mesFiltroValido(e.target.value);
            if (valido && valido !== mes) aplicar(valido);
          }}
          className="field mt-0 w-auto py-1.5"
        />
      </label>
      {permitirTodos && mes && (
        <button type="button" onClick={() => aplicar(null)} disabled={pendente} className="link text-sm">
          Ver todos
        </button>
      )}
      {resumo && <span className="text-sm text-muted">{resumo}</span>}
    </div>
  );
}
