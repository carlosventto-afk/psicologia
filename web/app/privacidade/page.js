import Link from "next/link";
import { SUBOPERADORES, RETENCAO, VERSAO_TEXTO } from "@/lib/privacidade-conteudo";

export const metadata = {
  title: "Política de Privacidade | PsiAgente",
  description: "Como o PsiAgente trata dados pessoais e de saúde, quem são os suboperadores e por quanto tempo guardamos.",
  alternates: { canonical: "/privacidade" },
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
          <h1 className="page-title">Política de Privacidade</h1>
          <p className="text-navy">
            O PsiAgente é uma ferramenta de gestão para psicólogas e psicólogos. Quem decide o que registrar sobre
            cada paciente é o profissional, que é o <strong>controlador</strong> dos dados; o PsiAgente atua como{" "}
            <strong>operador</strong> e só trata os dados para prestar o serviço (veja o{" "}
            <a className="underline" href="/termos-operador">Termo de Operador</a>).
          </p>
          <h2 className="font-display font-bold text-navy">Dados tratados</h2>
          <ul className="list-disc list-inside space-y-1 text-navy">
            <li>Cadastro do profissional e do paciente (nome, contato, documentos, endereço).</li>
            <li>Dados financeiros e fiscais (sessões, cobranças, recibos, notas fiscais).</li>
            <li>Prontuário: anamnese e anotações das sessões, que são dados pessoais sensíveis (saúde).</li>
            <li>Mensagens trocadas com o agente de WhatsApp do profissional.</li>
          </ul>
          <h2 className="font-display font-bold text-navy">Base legal</h2>
          <p className="text-navy">
            Execução do contrato com o profissional e tutela da saúde pelo profissional que atende o paciente. Cada
            prontuário é visível ao profissional que o criou; o administrador da plataforma pode acessá-lo apenas quando
            necessário para suporte ou obrigação legal.
          </p>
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
          <h2 className="font-display font-bold text-navy">Quanto tempo guardamos</h2>
          <ul className="list-disc list-inside space-y-1 text-navy">
            <li>Conversas com o agente de WhatsApp: {RETENCAO.chatDias} dias, depois apagadas automaticamente.</li>
            <li>Registro técnico das chamadas do agente: {RETENCAO.auditoriaDias} dias.</li>
            <li>Prontuário e documentos: pelo prazo de guarda exigido do profissional pelo Conselho Federal de Psicologia.</li>
          </ul>
          <h2 className="font-display font-bold text-navy">Direitos do titular</h2>
          <p className="text-navy">
            Pacientes exercem seus direitos (acesso, correção, eliminação, portabilidade) junto ao profissional que
            os atende, que é o controlador. O PsiAgente apoia o profissional nesses pedidos. Dúvidas sobre este
            texto: <a className="underline" href="https://wa.me/5591981910295">WhatsApp do PsiAgente</a>.
          </p>
        </div>
      </div>
    </div>
  );
}
