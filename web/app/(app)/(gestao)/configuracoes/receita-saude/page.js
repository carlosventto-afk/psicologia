import AvisoRecursoPago from "@/components/AvisoRecursoPago";
import ReceitaSaudeConfigForm from "@/components/ReceitaSaudeConfigForm";
import ReceitaSaudeSaida from "@/components/ReceitaSaudeSaida";
import {
  alterarModo,
  registrarDeclaracoes,
  aceitarTermo,
  ativarEmissorAcao,
  desativarEmissorAcao,
  alterarEmissaoAutomatica,
} from "@/lib/actions/receita-saude";
import { buscarEmissor } from "@/lib/data/receita-saude";
import { buscarUsuarioAtual } from "@/lib/data/usuario";
import { PLANOS } from "@/lib/planos";
import { ambienteOuNull, estadoDaTela } from "@/lib/receita-saude/tela-config";

// Só valores simples chegam aos componentes do navegador: o estado vem de estadoDaTela (sem CPF,
// CRP, tokens ou qualquer coisa da Rebots) e as ações do servidor são passadas como referência.
const ACOES = {
  alterarModo,
  registrarDeclaracoes,
  aceitarTermo,
  ativar: ativarEmissorAcao,
  desativar: desativarEmissorAcao,
  alterarEmissaoAutomatica,
};

export default async function PaginaReceitaSaudeConfig() {
  const usuario = await buscarUsuarioAtual();
  const emissor = await buscarEmissor();
  const estado = estadoDaTela({
    temCarneLeao: PLANOS[usuario.plano]?.temCarneLeao === true,
    emissor,
    usuario: { cpf: usuario.cpf, crp: usuario.crp },
    ambienteApi: ambienteOuNull(process.env.REBOTS_API_URL),
  });

  if (estado.tela === "plano") {
    return (
      <div className="space-y-6">
        <AvisoRecursoPago recurso="O Receita Saúde automático" />
        <ReceitaSaudeSaida saida={estado.saida} acoes={ACOES} />
      </div>
    );
  }

  if (estado.tela === "liberacao") {
    return (
      <div className="space-y-6">
        <h1 className="page-title">Receita Saúde automático</h1>
        <div className="card p-6">
          <p className="text-sm font-semibold text-navy">Solicite a liberação deste recurso</p>
          <p className="mt-1 text-sm text-muted">
            A emissão automática de recibos do Receita Saúde é liberada por profissional. Fale com o suporte da
            PsiAgente para pedir o acesso.
          </p>
        </div>
        <ReceitaSaudeSaida saida={estado.saida} acoes={ACOES} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <h1 className="page-title">Receita Saúde automático</h1>
      <ReceitaSaudeConfigForm estado={estado} acoes={ACOES} />
    </div>
  );
}
