import { buscarUsuarioAtual } from "@/lib/data/usuario";
import { temAssinaturaViva } from "@/lib/assinatura-viva";
import { PLANOS } from "@/lib/planos";
import { escolherPlano, escolherPlanoCartao } from "@/lib/actions/assinatura";
import EscolherPlanoForm from "@/components/EscolherPlanoForm";
import BannerTestePlano from "@/components/BannerTestePlano";
import { formatarMoeda } from "@/lib/formatar-moeda";

export default async function PaginaAssinatura() {
  const usuario = await buscarUsuarioAtual();
  const assinaturaViva = temAssinaturaViva(usuario);

  return (
    <div className="space-y-4">
      <h1 className="page-title">Assinatura</h1>

      <BannerTestePlano
        plano={usuario.teste_plano ?? usuario.plano}
        expiraEm={usuario.teste_expira_em}
        mostrarLink={false}
      />

      {usuario.assinatura_status === "inadimplente" && (
        <p className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-4 py-2">
          Seu último pagamento não foi confirmado. Você está temporariamente no plano Grátis. Regularize o
          pagamento para voltar ao plano {PLANOS[usuario.plano_pago]?.nome}.
        </p>
      )}

      {usuario.plano_pretendido && (
        <p className="text-sm text-blue-800 bg-blue-50 border border-blue-200 rounded-lg px-4 py-2">
          Sua mudança pra {PLANOS[usuario.plano_pretendido].nome} entra em vigor em{" "}
          {usuario.plano_pretendido_a_partir_de
            ? new Date(`${usuario.plano_pretendido_a_partir_de.slice(0, 10)}T00:00:00`).toLocaleDateString(
                "pt-BR"
              )
            : "breve"}
          .
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Object.values(PLANOS).map((plano) => (
          <div key={plano.id} className="card p-4 space-y-2">
            <p className="font-semibold text-navy">{plano.nome}</p>
            <p className="text-2xl font-bold text-navy">
              {plano.preco === 0 ? "Grátis" : formatarMoeda(plano.preco)}
              {plano.preco > 0 && <span className="text-sm font-normal text-muted"> /mês</span>}
            </p>
            {usuario.plano === plano.id ? (
              <>
                <p className="text-sm text-muted">Plano atual</p>
                {plano.preco > 0 && usuario.assinatura_forma_pagamento && (
                  <p className="text-xs text-muted">
                    Pagamento:{" "}
                    {usuario.assinatura_forma_pagamento === "CREDIT_CARD"
                      ? "cartão, cobrança automática"
                      : "boleto/Pix"}
                  </p>
                )}
              </>
            ) : plano.preco === 0 ? (
              <EscolherPlanoForm action={escolherPlano.bind(null, plano.id)} />
            ) : (
              <div className="space-y-2">
                {!assinaturaViva ? (
                  <EscolherPlanoForm
                    action={escolherPlanoCartao.bind(null, plano.id)}
                    rotulo="Cartão, cobrança automática"
                  />
                ) : null}
                <EscolherPlanoForm
                  action={escolherPlano.bind(null, plano.id)}
                  rotulo={assinaturaViva ? "Trocar para este plano" : "Boleto ou Pix, fatura todo mês"}
                />
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
