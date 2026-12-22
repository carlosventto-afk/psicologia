"use client";

import { useActionState } from "react";
import ReceitaSaudeChecklist from "@/components/ReceitaSaudeChecklist";
import ReceitaSaudeTermoForm from "@/components/ReceitaSaudeTermoForm";
import ReceitaSaudeAtivacao from "@/components/ReceitaSaudeAtivacao";

const estadoInicial = {};

const OPCOES = [
  {
    valor: "exportacao",
    rotulo: "Exportação em arquivo",
    ajuda: "Você baixa o arquivo do Carnê-Leão e o importa no e-CAC, como sempre.",
  },
  {
    valor: "rebots",
    rotulo: "Emissão automática",
    ajuda: "A PsiAgente emite o recibo no Receita Saúde assim que o recebimento é registrado e o envia ao paciente.",
  },
];

// Tela completa de configuração (liberada). `estado` vem de estadoDaTela (dados simples) e `acoes`
// são as ações do servidor, passadas pela página.
export default function ReceitaSaudeConfigForm({ estado, acoes }) {
  return (
    <div className="space-y-6">
      {estado.sandbox && (
        <p
          role="status"
          className="text-sm font-semibold text-yellow-800 bg-yellow-50 border border-yellow-200 rounded-lg px-4 py-2"
        >
          SANDBOX: sem validade fiscal. Os recibos emitidos neste ambiente são de teste e não vão para os pacientes.
        </p>
      )}
      {!estado.configurado && (
        <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-4 py-2">
          A emissão automática não está configurada neste ambiente. Avise o suporte da PsiAgente.
        </p>
      )}

      <ModoForm action={acoes.alterarModo} modo={estado.modo} />

      {estado.modo === "rebots" && (
        <>
          {estado.bloqueio && (
            <div role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-4 py-3 space-y-1">
              <p className="font-semibold">
                Emissão bloqueada{estado.bloqueio.desde ? ` desde ${estado.bloqueio.desde}` : ""}
              </p>
              <p>{estado.bloqueio.mensagem}</p>
              <p>Depois de corrigir, use o botão Reativar emissor mais abaixo.</p>
            </div>
          )}
          <ReceitaSaudeChecklist estado={estado} action={acoes.registrarDeclaracoes} />
          <ReceitaSaudeTermoForm estado={estado} action={acoes.aceitarTermo} />
          <ReceitaSaudeAtivacao estado={estado} acoes={acoes} />
        </>
      )}
    </div>
  );
}

function ModoForm({ action, modo }) {
  const [state, formAction, pending] = useActionState(action, estadoInicial);

  return (
    <form action={formAction} className="card p-6 space-y-3">
      <p className="text-sm font-semibold text-navy">Como emitir os recibos do Receita Saúde</p>

      <fieldset className="space-y-2">
        <legend className="sr-only">Modo de emissão</legend>
        {OPCOES.map((o) => (
          <label key={`${o.valor}-${modo}`} className="flex items-start gap-2 text-sm text-navy">
            <input type="radio" name="modo" value={o.valor} defaultChecked={modo === o.valor} className="mt-0.5 h-4 w-4" />
            <span>
              {o.rotulo}
              <span className="block text-xs text-muted">{o.ajuda}</span>
            </span>
          </label>
        ))}
      </fieldset>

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

      <button type="submit" disabled={pending} className="btn-outline">
        {pending ? "Salvando..." : "Salvar"}
      </button>
    </form>
  );
}
