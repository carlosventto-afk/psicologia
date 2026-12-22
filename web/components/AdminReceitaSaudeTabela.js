"use client";

import { useActionState } from "react";

const estadoInicial = {};

const CORES_ESTADO = {
  true: "bg-green-100 text-green-800",
  false: "bg-gray-100 text-gray-600",
};

// Tabela do mês do administrador: um profissional por linha, com o botão Liberar/Bloquear. `tabela`
// vem de montarTabela (textos prontos, só dado simples) e `acao` é alterarLiberadoAcao, passada
// pela página. O botão sempre pede um estado explícito (proximoLiberado): clicar duas vezes não
// desfaz o primeiro clique. Quem pode alterar é conferido no servidor; esta tela só mostra.
export default function AdminReceitaSaudeTabela({ tabela, rotuloMes, acao }) {
  if (tabela.vazia) {
    return <p className="empty-state">Nenhum profissional com plano de Carnê-Leão, liberação ou consumo neste mês.</p>;
  }

  const { totais } = tabela;
  return (
    <div className="card overflow-x-auto">
      <table className="w-full text-sm text-left">
        <caption className="sr-only">Receita Saúde por profissional em {rotuloMes}</caption>
        <thead>
          <tr className="text-navy font-semibold">
            <th scope="col" className="px-4 py-3">Profissional</th>
            <th scope="col" className="px-4 py-3">Modo</th>
            <th scope="col" className="px-4 py-3">Liberação</th>
            <th scope="col" className="px-4 py-3 text-right">Processamentos</th>
            <th scope="col" className="px-4 py-3 text-right">Valor</th>
          </tr>
        </thead>
        <tbody>
          {tabela.linhas.map((linha) => (
            <LinhaProfissional key={linha.owner} linha={linha} acao={acao} />
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-[var(--color-border)] font-semibold text-navy">
            <th scope="row" className="px-4 py-3 text-left">Total ({totais.rotuloProfissionais})</th>
            <td className="px-4 py-3" />
            <td className="px-4 py-3">{totais.rotuloLiberados}</td>
            <td className="px-4 py-3 text-right">{totais.processamentos}</td>
            <td className="px-4 py-3 text-right">{totais.valor}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function LinhaProfissional({ linha, acao }) {
  const [state, formAction, pending] = useActionState(acao, estadoInicial);

  return (
    <tr className="border-t border-[var(--color-border)] align-top">
      <th scope="row" className="px-4 py-3 text-left font-semibold text-navy">
        {linha.nome}
      </th>
      <td className="px-4 py-3 text-navy">{linha.modoRotulo}</td>
      <td className="px-4 py-3">
        <form action={formAction} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="owner" value={linha.owner} />
          <input type="hidden" name="liberado" value={String(linha.proximoLiberado)} />
          <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${CORES_ESTADO[linha.liberado]}`}>
            {linha.estadoRotulo}
          </span>
          <button
            type="submit"
            disabled={pending}
            aria-label={`${linha.botaoRotulo} ${linha.nome}`}
            className="btn-outline text-sm disabled:opacity-50"
          >
            {pending ? "Salvando..." : linha.botaoRotulo}
          </button>
        </form>
        {state?.error && (
          <p role="alert" className="mt-1 text-xs text-red-600">
            {state.error}
          </p>
        )}
        {state?.mensagem && (
          <p role="status" className="mt-1 text-xs text-green-700">
            {state.mensagem}
          </p>
        )}
      </td>
      <td className="px-4 py-3 text-right text-navy">{linha.processamentos}</td>
      <td className="px-4 py-3 text-right text-navy">{linha.valor}</td>
    </tr>
  );
}
