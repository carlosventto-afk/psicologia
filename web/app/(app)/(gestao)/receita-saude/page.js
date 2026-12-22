import Link from "next/link";
import { redirect } from "next/navigation";
import ReceitaSaudeAvisos from "@/components/ReceitaSaudeAvisos";
import ReceitaSaudeConsumo from "@/components/ReceitaSaudeConsumo";
import ReceitaSaudePendencias from "@/components/ReceitaSaudePendencias";
import ReceitaSaudeRecibos from "@/components/ReceitaSaudeRecibos";
import {
  emitirAgora,
  cancelarReciboAcao,
  reenviarCorrigidoAcao,
  emitirDeNovoAcao,
  reenviarEntregaAcao,
} from "@/lib/actions/receita-saude";
import { buscarEmissor, consumoPorMes, listarRecibos, situacaoDosPagamentos } from "@/lib/data/receita-saude";
import { buscarUsuarioAtual } from "@/lib/data/usuario";
import { hojeISO } from "@/lib/periodo-agenda";
import { PLANOS } from "@/lib/planos";
import {
  contarNaFila,
  emitirTodosDisponivel,
  estadoDoAcompanhamento,
  montarConsumo,
  pendenciaParaTela,
} from "@/lib/receita-saude/tela-acompanhamento";
import { linhasDosRecibos } from "@/lib/receita-saude/tela-recibos";
import { ambienteOuNull } from "@/lib/receita-saude/tela-config";

// Só valores simples chegam aos componentes: as linhas, as pendências e o consumo vêm de módulos
// puros (sem PDF, CPF, token ou nada cru da Rebots) e as ações do servidor vão como referência.
// O PDF não passa por aqui: abre pela rota /receita-saude/<id>/pdf.
const ACOES = {
  emitirAgora,
  cancelar: cancelarReciboAcao,
  reenviarCorrigido: reenviarCorrigidoAcao,
  emitirDeNovo: emitirDeNovoAcao,
  reenviarEntrega: reenviarEntregaAcao,
};

export default async function PaginaReceitaSaude() {
  const usuario = await buscarUsuarioAtual();
  const emissor = await buscarEmissor();
  const estado = estadoDoAcompanhamento({
    temCarneLeao: PLANOS[usuario.plano]?.temCarneLeao === true,
    emissor,
    ambienteApi: ambienteOuNull(process.env.REBOTS_API_URL),
  });

  // Sem plano, sem liberação ou no modo exportação não há o que acompanhar: a configuração explica.
  if (estado.acesso !== "ok") redirect("/configuracoes/receita-saude");

  const [recibos, meses, pagamentos] = await Promise.all([listarRecibos(), consumoPorMes(), situacaoDosPagamentos()]);

  const hoje = hojeISO();
  const linhas = linhasDosRecibos(recibos, { ambienteAtual: estado.ambienteAtual, hoje });
  const emitirTodos = emitirTodosDisponivel({
    estado,
    elegiveis: pagamentos.elegiveis,
    naFila: contarNaFila(linhas, estado.ambienteAtual),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="page-title">Receita Saúde</h1>
        <Link href="/configuracoes/receita-saude" className="link text-sm">
          Configurações do Receita Saúde
        </Link>
      </div>

      <ReceitaSaudeAvisos estado={estado} />
      <ReceitaSaudeConsumo consumo={montarConsumo(meses, hoje.slice(0, 7))} />
      <ReceitaSaudePendencias pendencias={pagamentos.pendencias.map(pendenciaParaTela)} />
      <ReceitaSaudeRecibos linhas={linhas} emitirTodos={emitirTodos} acoes={ACOES} />
    </div>
  );
}
