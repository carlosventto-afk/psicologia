import RecebimentoLoteForm from "@/components/RecebimentoLoteForm";
import { buscarPaciente } from "@/lib/data/pacientes";
import { listarSessoesReceptiveis } from "@/lib/data/recebimentos";
import { listarContas } from "@/lib/data/contas";
import { listarResponsaveisDoPaciente } from "@/lib/data/responsaveis-financeiros";
import { registrarRecebimentoLote } from "@/lib/actions/recebimentos";
import { hojeISO } from "@/lib/periodo-agenda";
import { sessaoNoMes, rotuloCompetencia, resumoCompetencia } from "@/lib/cobranca";
import { competenciaAtual } from "@/lib/competencia";
import CompetenciaBar from "@/components/CompetenciaBar";

export default async function PaginaReceberSessoesPaciente({ params, searchParams }) {
  const { id } = await params;
  const { mes } = await searchParams;
  const pacienteId = Number(id);
  const [paciente, sessoes, contas, responsaveis] = await Promise.all([
    buscarPaciente(pacienteId),
    listarSessoesReceptiveis(pacienteId),
    listarContas(),
    listarResponsaveisDoPaciente(pacienteId),
  ]);
  const mesAtivo = await competenciaAtual(mes);
  const sessoesDoMes = mesAtivo ? sessoes.filter((s) => sessaoNoMes(s, mesAtivo)) : sessoes;
  const acaoComId = registrarRecebimentoLote.bind(null, pacienteId);

  return (
    <div className="space-y-4">
      <h1 className="page-title">Receber sessões — {paciente.nome}</h1>
      <CompetenciaBar
        mes={mesAtivo}
        resumo={
          mesAtivo
            ? resumoCompetencia({
                mes: mesAtivo,
                qtd: sessoesDoMes.length,
                total: sessoes.length,
                substantivo: ["sessão a receber", "sessões a receber"],
              })
            : undefined
        }
      />
      <RecebimentoLoteForm
        key={mesAtivo ?? "todos"}
        action={acaoComId}
        sessoes={sessoesDoMes}
        textoVazio={
          mesAtivo && sessoes.length > 0
            ? `Nenhuma sessão em aberto em ${rotuloCompetencia(mesAtivo)}. Use "Ver todos" para ver as de outros meses; aqui só é possível registrar crédito antecipado.`
            : undefined
        }
        contas={contas}
        responsaveis={responsaveis}
        dataInicial={hojeISO()}
      />
    </div>
  );
}
