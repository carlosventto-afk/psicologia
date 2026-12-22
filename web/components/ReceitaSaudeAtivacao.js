"use client";

import { useActionState, useId } from "react";
import { comMomento, maisRecente } from "@/lib/receita-saude/resposta-recente";
import { PRECO_POR_PROCESSAMENTO_TEXTO } from "@/lib/receita-saude/termo";

const estadoInicial = {};

// Ativação do emissor (Ativar, ou Reativar depois de um bloqueio), desativação e a chave
// "emitir automaticamente". Quem decide se o botão fica habilitado é `estado.podeAtivar`; a ação do
// servidor refaz a conferência do checklist de qualquer jeito.
export default function ReceitaSaudeAtivacao({ estado, acoes }) {
  const [stAtivar, ativar, ativando] = useActionState(comMomento(acoes.ativar), estadoInicial);
  const [stDesativar, desativar, desativando] = useActionState(comMomento(acoes.desativar), estadoInicial);
  const [stChave, alterarChave, salvandoChave] = useActionState(acoes.alterarEmissaoAutomatica, estadoInicial);
  // Ativar e desativar guardam cada um o seu último resultado; só o da ação mais recente é mostrado
  // (senão "Emissor ativado." e "Emissor desativado." apareceriam juntos).
  const resposta = maisRecente(stAtivar, stDesativar);
  const idMotivo = useId();

  const reativar = estado.situacao === "bloqueado";
  const faltam = estado.total - estado.cumpridos;

  return (
    <div className="card p-6 space-y-4">
      <div className="space-y-1">
        <p className="text-sm font-semibold text-navy">Emissor</p>
        <p className="text-sm text-navy">
          Situação: <span className="font-semibold">{estado.situacao}</span>
          {estado.situacao === "ativo" && estado.ativoDesde ? ` (desde ${estado.ativoDesde})` : ""}
        </p>
        {estado.ativadoEmOutroAmbiente && (
          <p className="text-xs text-muted">
            O emissor foi ativado no outro ambiente (teste ou produção). Ative-o de novo para usar neste.
          </p>
        )}
        <p className="text-xs text-muted">Preço: {PRECO_POR_PROCESSAMENTO_TEXTO}.</p>
      </div>

      <div className="flex flex-wrap items-start gap-3">
        {estado.situacao !== "ativo" && (
          <form action={ativar} className="space-y-1">
            <button
              type="submit"
              disabled={!estado.podeAtivar || ativando}
              aria-describedby={estado.podeAtivar ? undefined : idMotivo}
              className="btn-primary disabled:opacity-50"
            >
              {ativando ? (reativar ? "Reativando..." : "Ativando...") : reativar ? "Reativar emissor" : "Ativar"}
            </button>
            {!estado.podeAtivar && (
              <p id={idMotivo} className="max-w-xs text-xs text-muted">
                {estado.completo
                  ? "A emissão automática não está configurada neste ambiente."
                  : `Cumpra ${faltam === 1 ? "o item pendente" : `os ${faltam} itens pendentes`} do checklist para ativar.`}
              </p>
            )}
          </form>
        )}
        {estado.temEmissorAtivado && (
          <form action={desativar}>
            <button type="submit" disabled={desativando} className="btn-outline">
              {desativando ? "Desativando..." : "Desativar emissor"}
            </button>
          </form>
        )}
      </div>

      {resposta?.error && (
        <p role="alert" className="text-sm text-red-600">
          {resposta.error}
        </p>
      )}
      {resposta?.mensagem && (
        <p role="status" className="text-sm text-green-700">
          {resposta.mensagem}
        </p>
      )}

      {estado.mostrarChave && (
        <form action={alterarChave} className="space-y-2 border-t border-border pt-4">
          <label className="flex items-start gap-2 text-sm text-navy">
            <input
              key={String(estado.emissaoAutomatica)}
              type="checkbox"
              name="emissao_automatica"
              defaultChecked={estado.emissaoAutomatica}
              className="mt-0.5 h-4 w-4"
            />
            Emitir o recibo automaticamente ao registrar um recebimento
          </label>
          <p className="text-xs text-muted">
            Com a chave desligada, os recibos só são criados quando você mandar emitir. Os que já estão na fila seguem
            normalmente.
          </p>
          {stChave?.error && (
            <p role="alert" className="text-sm text-red-600">
              {stChave.error}
            </p>
          )}
          {stChave?.mensagem && (
            <p role="status" className="text-sm text-green-700">
              {stChave.mensagem}
            </p>
          )}
          <button type="submit" disabled={salvandoChave} className="btn-outline">
            {salvandoChave ? "Salvando..." : "Salvar"}
          </button>
        </form>
      )}
    </div>
  );
}
