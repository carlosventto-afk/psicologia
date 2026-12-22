import Link from "next/link";

// Pagamentos que ainda não viraram recibo porque a validação local os recusou (sem gastar um
// processamento). Cada um mostra o motivo e, quando o problema está no cadastro, o link para
// corrigi-lo. `pendencias` vem de pendenciaParaTela (texto pronto): sem CPF nem dado cru.
export default function ReceitaSaudePendencias({ pendencias }) {
  if (pendencias.length === 0) return null;

  return (
    <section className="card p-6 space-y-3" aria-labelledby="pendencias-titulo">
      <div className="space-y-1">
        <h2 id="pendencias-titulo" className="text-lg font-bold text-navy">
          Pendências ({pendencias.length})
        </h2>
        <p className="text-xs text-muted">
          Estes pagamentos não viraram recibo e nada foi cobrado por eles. Corrija o cadastro e o pagamento volta a ser
          considerado na próxima emissão.
        </p>
      </div>

      <ul className="space-y-3">
        {pendencias.map((p) => (
          <li key={p.chave} className="rounded-lg border border-yellow-200 bg-yellow-50 px-4 py-3 text-sm space-y-1">
            <p className="font-semibold text-navy">{p.titulo}</p>
            {p.detalhe && <p className="text-muted">{p.detalhe}</p>}
            <p className="text-yellow-900">{p.motivo}</p>
            {p.link && (
              <Link href={p.link.href} className="link inline-block">
                {p.link.rotulo}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
