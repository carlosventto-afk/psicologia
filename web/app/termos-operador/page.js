import Link from "next/link";
import { SUBOPERADORES, RETENCAO, VERSAO_TEXTO } from "@/lib/privacidade-conteudo";

export const metadata = {
  title: "Termo de Operador de Dados | PsiAgente",
  description: "Termo entre o profissional (controlador) e o PsiAgente (operador) sobre o tratamento de dados.",
  alternates: { canonical: "/termos-operador" },
};

export default function Pagina() {
  return (
    <div className="min-h-screen flex flex-col items-center px-4 py-10">
      <div className="w-full max-w-2xl">
        <Link href="/">
          <img src="/logo.svg" alt="PsiAgente" className="h-8 w-auto mb-8" />
        </Link>

        <div className="card p-8 space-y-4">
          <p className="text-sm font-semibold text-navy">
            Minuta — em revisão jurídica. Versão {VERSAO_TEXTO}.
          </p>
          <h1 className="page-title">Termo de Operador de Dados</h1>
          <p className="text-navy">
            Este termo vale entre o profissional (controlador) e o PsiAgente (operador) e complementa a{" "}
            <a className="underline" href="/privacidade">Política de Privacidade</a>.
          </p>
          <ol className="list-decimal list-inside space-y-3 text-navy">
            <li>O PsiAgente trata os dados somente conforme as instruções do profissional e para prestar o serviço contratado.</li>
            <li>Os dados são sigilosos: o acesso é restrito ao profissional dono do registro e a quem opera a plataforma, apenas quando necessário.</li>
            <li>Adotamos medidas técnicas de segurança, incluindo controle de acesso por profissional no banco de dados.</li>
            <li>Os suboperadores abaixo podem tratar dados em nosso nome; avisaremos sobre mudanças relevantes na lista.</li>
            <li>Ao fim do contrato, os dados são devolvidos ou eliminados a pedido do profissional, respeitados os prazos legais de guarda.</li>
            <li>Comunicaremos o profissional e a ANPD em caso de incidente de segurança que possa causar risco relevante.</li>
          </ol>
          <h2 className="font-display font-bold text-navy">Suboperadores</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-navy">
              <thead>
                <tr className="text-left">
                  <th className="pr-3 py-1">Empresa</th>
                  <th className="pr-3 py-1">País</th>
                  <th className="pr-3 py-1">Para quê</th>
                  <th className="py-1">Dados</th>
                </tr>
              </thead>
              <tbody>
                {SUBOPERADORES.map((s) => (
                  <tr key={s.nome} className="align-top border-t border-border">
                    <td className="pr-3 py-2 font-semibold">{s.nome}</td>
                    <td className="pr-3 py-2">{s.pais}</td>
                    <td className="pr-3 py-2">{s.finalidade}</td>
                    <td className="py-2">{s.dados}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
