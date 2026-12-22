"use client";

import { useState, useTransition } from "react";
import { PRECO_TEXTO } from "@/lib/receita-saude/acoes-recibo";

const FALHA_DE_REDE = "Não foi possível concluir a operação agora. Tente de novo em instantes.";

// "Emitir todos": cria os recibos dos pagamentos ainda sem recibo e envia os que estão na fila.
// Só aparece com a chave "emitir automaticamente" desligada (a página decide, por
// emitirTodosDisponivel). Não existe "Emitir" por recibo: com a chave desligada os recibos nem
// existem antes disto. `aguardando` é o número de pagamentos e recibos na fila.
export default function ReceitaSaudeEmitirTodos({ aguardando, acao }) {
  const [pendente, iniciar] = useTransition();
  const [retorno, setRetorno] = useState(null);

  function emitir() {
    setRetorno(null);
    iniciar(async () => {
      try {
        const resultado = await acao();
        setRetorno(resultado?.error || resultado?.mensagem ? resultado : { error: FALHA_DE_REDE });
      } catch {
        setRetorno({ error: FALHA_DE_REDE });
      }
    });
  }

  return (
    <div className="rounded-lg border border-border bg-white px-4 py-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-navy">
          A emissão automática está desligada. {aguardando === 1 ? "Há 1 item aguardando" : `Há ${aguardando} itens aguardando`}{" "}
          para ser emitido.
        </p>
        <button type="button" disabled={pendente} onClick={emitir} className="btn-primary disabled:opacity-50">
          {pendente ? "Emitindo..." : "Emitir todos"}
        </button>
      </div>
      <p className="text-xs text-muted">Cada recibo emitido conta como um processamento ({PRECO_TEXTO}).</p>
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
  );
}
