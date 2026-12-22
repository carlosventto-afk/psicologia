import Link from "next/link";
import {
  intervaloDoMes,
  mesDoParametro,
  valorMes,
  rotuloMes,
  hojeSaoPaulo,
} from "@/lib/cobranca";
import { listarPacientesComPendencias } from "@/lib/data/cobrancas";
import { competenciaAtual } from "@/lib/competencia";
import {
  criarCobrancasDoMes,
  gerarCobrancasDaCompetencia,
  desfazerCobrancasGeradas,
} from "@/lib/actions/cobrancas";
import GerarTodasCobrancas from "@/components/GerarTodasCobrancas";
import NovaCobrancaMesForm from "@/components/NovaCobrancaMesForm";
import CompetenciaBar from "@/components/CompetenciaBar";

export default async function PaginaNovaCobranca({ searchParams }) {
  const { mes: mesParam } = await searchParams;
  const mes = mesDoParametro(await competenciaAtual(mesParam));
  const { inicio, fim } = intervaloDoMes(mes.ano, mes.mes);
  const pacientes = await listarPacientesComPendencias({ inicio, fim });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="page-title">Nova cobrança</h1>
        <Link href="/cobrancas" className="link text-sm">
          Voltar às cobranças
        </Link>
      </div>

      <CompetenciaBar mes={valorMes(mes)} permitirTodos={false} />

      <GerarTodasCobrancas
        key={`gerar-${valorMes(mes)}`}
        action={gerarCobrancasDaCompetencia}
        desfazer={desfazerCobrancasGeradas}
        mes={valorMes(mes)}
        rotuloMes={rotuloMes(mes)}
        pacientes={pacientes}
        hoje={hojeSaoPaulo()}
      />

      <NovaCobrancaMesForm
        key={valorMes(mes)}
        action={criarCobrancasDoMes}
        periodo={inicio}
        pacientes={pacientes}
        rotuloMes={rotuloMes(mes)}
      />
    </div>
  );
}
