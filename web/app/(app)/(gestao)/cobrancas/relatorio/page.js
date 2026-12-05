import Link from "next/link";
import { listarCobrancasParaRelatorio } from "@/lib/data/cobrancas";
import { listarPacientesParaSelect } from "@/lib/data/pacientes";
import { mesFiltroValido, rotuloMes } from "@/lib/cobranca";
import { relatorioDeCobrancas, relatorioEmTexto, rotuloDoTotal } from "@/lib/relatorio-cobrancas";
import { hojeISO } from "@/lib/periodo-agenda";
import { formatarMoeda } from "@/lib/formatar-moeda";
import { dataBR } from "@/components/SituacaoCobrancaBadge";
import AcoesRelatorio from "@/components/AcoesRelatorio";

export default async function PaginaRelatorioCobrancas({ searchParams }) {
  const { paciente = "", mes = "" } = await searchParams;
  const pacienteId = Number(paciente) || null;
  const mesValido = mesFiltroValido(mes);

  const [cobrancas, pacientes] = await Promise.all([
    listarCobrancasParaRelatorio({ pacienteId: pacienteId ?? undefined, periodo: mesValido ?? undefined }),
    pacienteId ? listarPacientesParaSelect(null, pacienteId) : [],
  ]);
  const relatorio = relatorioDeCobrancas(cobrancas);

  const periodo = mesValido
    ? rotuloMes({ ano: Number(mesValido.slice(0, 4)), mes: Number(mesValido.slice(5)) })
    : "Todos os meses";
  const nomePaciente = pacientes.find((p) => Number(p.id) === pacienteId)?.nome ?? null;
  const hoje = hojeISO();

  const filtros = new URLSearchParams();
  if (mesValido) filtros.set("mes", mesValido);
  if (pacienteId) filtros.set("paciente", String(pacienteId));
  const voltar = `/cobrancas${filtros.size ? `?${filtros}` : ""}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="page-title">Cobranças em aberto</h1>
        <Link href={voltar} className="link text-sm print:hidden">
          Voltar para Cobranças
        </Link>
      </div>

      <p className="text-sm text-muted">
        {[periodo, nomePaciente, `gerado em ${dataBR(hoje)}`].filter(Boolean).join(" · ")}
      </p>

      {relatorio.quantidade === 0 ? (
        <p className="empty-state">
          Nenhuma cobrança em aberto com esses filtros. O relatório mostra só cobranças já geradas.
        </p>
      ) : (
        <>
          <p data-total-relatorio className="card px-4 py-3 text-lg font-bold text-navy">
            {rotuloDoTotal(relatorio)}
          </p>

          <div className="space-y-2 print:hidden">
            <AcoesRelatorio
              texto={relatorioEmTexto(relatorio, { periodo, paciente: nomePaciente, geradoEm: hoje })}
              nomeArquivo={`cobrancas-em-aberto-${mesValido ?? hoje}.txt`}
            />
            <p className="text-sm text-muted">
              Entram só as cobranças já geradas. Para salvar em PDF, clique em imprimir e escolha “Salvar como PDF”.
            </p>
          </div>

          <section data-resumo-relatorio className="card px-4 py-3 text-sm">
            <h2 className="font-semibold text-navy">Resumo</h2>
            <ol className="mt-2 divide-y divide-border">
              {relatorio.itens.map((item, i) => (
                <li key={item.id} className="flex break-inside-avoid justify-between gap-3 py-1 print:py-0.5">
                  <span>
                    {i + 1}. {item.pacientes}
                  </span>
                  <span className="whitespace-nowrap">{formatarMoeda(item.valor)}</span>
                </li>
              ))}
            </ol>
          </section>

          <ol className="space-y-3">
            {relatorio.itens.map((item) => (
              <li key={item.id} data-item-relatorio className="card break-inside-avoid px-4 py-3 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <Link href={`/cobrancas/${item.id}`} data-titulo-item className="font-semibold text-navy">
                    {item.pacientes}
                  </Link>
                  <p className="font-semibold text-navy">{formatarMoeda(item.valor)}</p>
                </div>
                {item.pagador && <p className="text-muted">Quem paga: {item.pagador}</p>}
                <p data-mensagem className="mt-2 whitespace-pre-wrap">
                  {item.texto}
                </p>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
