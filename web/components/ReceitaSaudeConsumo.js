import { PRECO_TEXTO } from "@/lib/receita-saude/tela-acompanhamento";

// Consumo do Receita Saúde: o cartão do mês atual e a lista dos meses anteriores. `consumo` vem de
// montarConsumo (textos prontos); só entra o que foi processado em produção, então recibo de teste
// nunca soma aqui. Preço: apenas o texto único de PRECO_TEXTO.
export default function ReceitaSaudeConsumo({ consumo }) {
  const { atual, anteriores } = consumo;

  return (
    <section className="card p-6 space-y-4" aria-labelledby="consumo-titulo">
      <div className="space-y-1">
        <h2 id="consumo-titulo" className="text-lg font-bold text-navy">
          Consumo de {atual.rotulo}
        </h2>
        <p className="text-xs text-muted">Preço: {PRECO_TEXTO}.</p>
      </div>

      <div className="space-y-1">
        <p className="text-sm text-navy">
          <span className="font-semibold">Processamentos: {atual.processamentos}</span>
          {" · "}
          <span className="font-semibold">Valor: {atual.valor}</span>
        </p>
        <p className="text-sm text-muted">{atual.composicao}</p>
        {atual.falhas > 0 && (
          <p role="status" className="text-sm text-red-700">
            Com erro: {atual.falhas}. Os processamentos com erro entram na contagem enquanto não for confirmado se são
            cobrados.
          </p>
        )}
      </div>

      {anteriores.length > 0 && (
        <div className="space-y-2 border-t border-border pt-4">
          <h3 className="text-sm font-semibold text-navy">Meses anteriores</h3>
          <ul className="space-y-1">
            {anteriores.map((m) => (
              <li key={m.mes} className="flex flex-wrap items-baseline justify-between gap-x-4 text-sm text-navy">
                <span className="font-semibold">{m.rotulo}</span>
                <span>
                  Processamentos: {m.processamentos} · Valor: {m.valor}
                  {m.falhas > 0 && <span className="text-red-700"> (com erro: {m.falhas})</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
