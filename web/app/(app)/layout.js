import { buscarUsuarioAtual } from "@/lib/data/usuario";
import SidebarNav from "@/components/SidebarNav";
import BannerTestePlano from "@/components/BannerTestePlano";

export default async function LayoutApp({ children }) {
  const usuario = await buscarUsuarioAtual();

  return (
    <div className="min-h-screen lg:flex print:block">
      {/* Menu e avisos não vão para o papel. */}
      <div className="contents print:hidden">
        <SidebarNav
          ehAdmin={usuario.role === "admin"}
          nome={usuario.nome}
          papel={usuario.role}
          plano={usuario.plano}
        />
      </div>

      <div className="min-w-0 flex-1 overflow-x-hidden print:overflow-visible">
        {!usuario.aprovado && (
          <div className="border-b border-yellow-200 bg-yellow-50 px-4 py-2 text-sm text-yellow-800 print:hidden">
            Seu cadastro está pendente de aprovação por um administrador. Você já
            pode usar a ferramenta normalmente enquanto aguarda.
          </div>
        )}
        <div className="contents print:hidden">
          <BannerTestePlano
            plano={usuario.teste_plano ?? usuario.plano}
            expiraEm={usuario.teste_expira_em}
          />
        </div>
        <main className="mx-auto max-w-5xl px-4 py-6 lg:px-8 print:max-w-none print:p-0">{children}</main>
      </div>
    </div>
  );
}
