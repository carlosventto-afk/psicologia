import ReceitaSaudeEmitirTodos from "@/components/ReceitaSaudeEmitirTodos";
import ReceitaSaudeReciboAcoes from "@/components/ReceitaSaudeReciboAcoes";

const CORES_STATUS = {
  ok: "bg-green-100 text-green-800",
  erro: "bg-red-100 text-red-800",
  neutro: "bg-blue-50 text-blue-800",
  cinza: "bg-gray-100 text-gray-600",
};

// Lista de recibos com status, pagador, valor, data e as ações de cada um. `linhas` vem de
// linhasDosRecibos (texto pronto, sem PDF nem CPF) e `acoes` são as ações do servidor, passadas pela
// página. `emitirTodos` ({ visivel, aguardando }) vem de emitirTodosDisponivel.
export default function ReceitaSaudeRecibos({ linhas, emitirTodos, acoes }) {
  return (
    <section className="space-y-3" aria-labelledby="recibos-titulo">
      <h2 id="recibos-titulo" className="text-lg font-bold text-navy">
        Recibos
      </h2>

      {emitirTodos.visivel && <ReceitaSaudeEmitirTodos aguardando={emitirTodos.aguardando} acao={acoes.emitirAgora} />}

      {linhas.length === 0 ? (
        <p className="empty-state">Nenhum recibo ainda. Os recibos aparecem aqui assim que um recebimento é registrado.</p>
      ) : (
        <ul className="space-y-3">
          {linhas.map((l) => (
            <li key={l.id} className="card px-4 py-3 text-sm space-y-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-0.5">
                  <p className="font-semibold text-navy">
                    {l.pagador} — {l.valor}
                  </p>
                  <p className="text-xs text-muted">
                    Recibo nº {l.id}
                    {l.dataPagamento && ` · pago em ${l.dataPagamento}`}
                    {l.emitidoEm && ` · emitido em ${l.emitidoEm}`}
                    {l.canceladoEm && ` · cancelado em ${l.canceladoEm}`}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {l.sandbox && (
                    <span className="inline-block rounded border border-yellow-300 bg-yellow-50 px-2 py-0.5 text-xs font-bold text-yellow-800">
                      SANDBOX
                    </span>
                  )}
                  <span
                    className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${CORES_STATUS[l.statusTom] ?? CORES_STATUS.neutro}`}
                  >
                    {l.statusRotulo}
                  </span>
                </div>
              </div>

              {l.statusAjuda && <p className="text-xs text-muted">{l.statusAjuda}</p>}
              {l.erro && (
                <p className="text-red-700">
                  {l.erro}
                  {l.erroReenviavel && " Corrija o problema e use Reenviar corrigido."}
                </p>
              )}
              {l.aviso && <p className="text-yellow-800">Aviso: {l.aviso}</p>}
              {l.motivoCancelamento && <p className="text-muted">Motivo do cancelamento: {l.motivoCancelamento}</p>}
              {l.refeito && <p className="text-xs text-muted">Já existe um recibo novo para este pagamento.</p>}
              {l.foraDoAmbiente && (
                <p className="text-xs text-muted">
                  Recibo do outro ambiente (teste ou produção): cancelar e emitir de novo ficam indisponíveis aqui.
                </p>
              )}

              <ReceitaSaudeReciboAcoes linha={l} acoes={acoes} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
