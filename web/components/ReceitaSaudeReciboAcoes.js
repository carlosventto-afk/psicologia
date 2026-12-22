"use client";

import { useState, useTransition } from "react";
import { ACOES, MOTIVO_MAXIMO, ROTULOS_ACAO, textosDoCancelamento } from "@/lib/receita-saude/acoes-recibo";

const FALHA_DE_REDE = "Não foi possível concluir a operação agora. Tente de novo em instantes.";

// Ações de UM recibo. `linha.acoes` (de linhasDosRecibos) diz quais botões existem; as ações do
// servidor (`acoes`, passadas pela página) conferem dono, plano e estado de novo. O retorno de
// cada ação ({ mensagem } ou { error }) aparece logo abaixo: a recusa mostra o motivo. O componente
// fica montado mesmo sem botões, para o resultado de uma ação (ex.: "Cancelamento solicitado")
// continuar visível depois que a lista é atualizada.
export default function ReceitaSaudeReciboAcoes({ linha, acoes }) {
  const [pendente, iniciar] = useTransition();
  const [retorno, setRetorno] = useState(null);
  const [confirmando, setConfirmando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [atual, setAtual] = useState(null);

  function executar(nome, chamar, { aoConcluir } = {}) {
    setRetorno(null);
    setAtual(nome);
    iniciar(async () => {
      try {
        const resultado = await chamar();
        setRetorno(resultado?.error || resultado?.mensagem ? resultado : { error: FALHA_DE_REDE });
        if (!resultado?.error && aoConcluir) aoConcluir();
      } catch {
        setRetorno({ error: FALHA_DE_REDE });
      }
    });
  }

  const tem = (acao) => linha.acoes.includes(acao);
  const textos = textosDoCancelamento({ prazoVencido: linha.cancelamentoForaDoPrazo });

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        {tem(ACOES.VER_PDF) && (
          <a href={`/receita-saude/${linha.id}/pdf`} target="_blank" rel="noopener noreferrer" className="link">
            {ROTULOS_ACAO[ACOES.VER_PDF]}
          </a>
        )}
        {tem(ACOES.REENVIAR_ENTREGA) && (
          <button
            type="button"
            disabled={pendente}
            onClick={() => executar(ACOES.REENVIAR_ENTREGA, () => acoes.reenviarEntrega(linha.id))}
            className="link disabled:opacity-50"
          >
            {ROTULOS_ACAO[ACOES.REENVIAR_ENTREGA]}
          </button>
        )}
        {tem(ACOES.REENVIAR_CORRIGIDO) && (
          <button
            type="button"
            disabled={pendente}
            onClick={() => executar(ACOES.REENVIAR_CORRIGIDO, () => acoes.reenviarCorrigido(linha.id))}
            className="link disabled:opacity-50"
          >
            {ROTULOS_ACAO[ACOES.REENVIAR_CORRIGIDO]}
          </button>
        )}
        {tem(ACOES.EMITIR_DE_NOVO) && (
          <button
            type="button"
            disabled={pendente}
            onClick={() => executar(ACOES.EMITIR_DE_NOVO, () => acoes.emitirDeNovo(linha.id))}
            className="link disabled:opacity-50"
          >
            {ROTULOS_ACAO[ACOES.EMITIR_DE_NOVO]}
          </button>
        )}
        {tem(ACOES.CANCELAR) && !confirmando && (
          <button
            type="button"
            disabled={pendente}
            onClick={() => {
              setRetorno(null);
              setConfirmando(true);
            }}
            className="link text-red-600 disabled:opacity-50"
          >
            {ROTULOS_ACAO[ACOES.CANCELAR]}
          </button>
        )}
        {pendente && <span className="text-xs text-muted">Aguarde...</span>}
      </div>

      {tem(ACOES.CANCELAR) && confirmando && (
        <div role="group" aria-label="Confirmar o cancelamento" className="rounded-lg border border-red-200 bg-red-50 p-3 space-y-2 text-sm">
          <p className="font-semibold text-red-800">Cancelar este recibo?</p>
          <ul className="list-disc space-y-1 pl-5 text-red-800">
            {textos.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          <label className="block text-navy">
            Motivo do cancelamento (obrigatório)
            <input
              type="text"
              value={motivo}
              maxLength={MOTIVO_MAXIMO}
              onChange={(e) => setMotivo(e.target.value)}
              className="field mt-1"
            />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={pendente || motivo.trim() === ""}
              onClick={() =>
                executar(ACOES.CANCELAR, () => acoes.cancelar(linha.id, motivo.trim()), {
                  aoConcluir: () => {
                    setConfirmando(false);
                    setMotivo("");
                  },
                })
              }
              className="btn-dark disabled:opacity-50"
            >
              {pendente && atual === ACOES.CANCELAR ? "Cancelando..." : "Confirmar cancelamento"}
            </button>
            <button type="button" disabled={pendente} onClick={() => setConfirmando(false)} className="link">
              Voltar
            </button>
          </div>
        </div>
      )}

      {retorno?.error && (
        <p role="alert" className="max-w-xl text-sm text-red-600">
          {retorno.error}
        </p>
      )}
      {retorno?.mensagem && (
        <p role="status" className="max-w-xl text-sm text-green-700">
          {retorno.mensagem}
        </p>
      )}
    </div>
  );
}
