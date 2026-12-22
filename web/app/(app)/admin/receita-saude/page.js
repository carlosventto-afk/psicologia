import Link from "next/link";
import { redirect } from "next/navigation";
import AdminReceitaSaudeTabela from "@/components/AdminReceitaSaudeTabela";
import { alterarLiberadoAcao } from "@/lib/actions/receita-saude-admin";
import { tabelaAdminDoMes } from "@/lib/data/receita-saude";
import { buscarUsuarioAtual } from "@/lib/data/usuario";
import { hojeISO } from "@/lib/periodo-agenda";
import { PRECO_TEXTO } from "@/lib/receita-saude/tela-acompanhamento";
import { ROTA_ADMIN, mesDaBusca, montarTabela, navegacaoDoMes } from "@/lib/receita-saude/tela-admin";

// O layout de admin deixa entrar também quem só cria conteúdo (Blog), então a página confere o
// papel como as demais páginas de admin. É só conveniência: tabelaAdminDoMes e alterarLiberado
// conferem o administrador de novo no servidor, pela sessão.
export default async function PaginaAdminReceitaSaude({ searchParams }) {
  const usuario = await buscarUsuarioAtual();
  if (usuario.role !== "admin") {
    redirect("/admin/artigos");
  }

  const { mes: mesPedido } = await searchParams;
  const hoje = hojeISO();
  const mes = mesDaBusca(mesPedido, hoje);
  const navegacao = navegacaoDoMes(mes, hoje);
  const tabela = montarTabela(await tabelaAdminDoMes(mes));

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h1 className="page-title">Receita Saúde</h1>
        <p className="text-sm text-muted">
          Quem pode emitir recibos automaticamente e o consumo do mês, só de produção (o ambiente de teste não conta).
          Preço: {PRECO_TEXTO}.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          {navegacao.anterior ? (
            <Link href={navegacao.anterior.href} className="btn-outline text-sm" aria-label={`Mês anterior: ${navegacao.anterior.rotulo}`}>
              ‹
            </Link>
          ) : null}
          <h2 className="min-w-40 text-center text-lg font-bold text-navy first-letter:uppercase">{navegacao.rotulo}</h2>
          {navegacao.proximo ? (
            <Link href={navegacao.proximo.href} className="btn-outline text-sm" aria-label={`Próximo mês: ${navegacao.proximo.rotulo}`}>
              ›
            </Link>
          ) : null}
        </div>

        {navegacao.atual && (
          <Link href={navegacao.atual.href} className="link text-sm">
            Voltar ao mês atual
          </Link>
        )}

        <form method="get" action={ROTA_ADMIN} className="flex items-center gap-2 text-sm text-muted sm:ml-auto">
          <label htmlFor="mes-admin-receita-saude">Ir para</label>
          <input
            id="mes-admin-receita-saude"
            type="month"
            name="mes"
            defaultValue={mes}
            min="2000-01"
            max="2999-12"
            pattern="\d{4}-\d{2}"
            placeholder="AAAA-MM"
            className="field mt-0 w-auto py-1.5"
          />
          <button type="submit" className="btn-outline text-sm">
            Ver
          </button>
        </form>
      </div>

      <AdminReceitaSaudeTabela tabela={tabela} rotuloMes={navegacao.rotulo} acao={alterarLiberadoAcao} />
    </div>
  );
}
