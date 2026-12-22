import Link from "next/link";
import { listarPagamentosElegiveis } from "@/lib/data/carne-leao";
import { buscarUsuarioAtual } from "@/lib/data/usuario";
import { buscarEmissor } from "@/lib/data/receita-saude";
import { calcularPeriodo, hojeISO, deslocarData, formatarRotuloPeriodo } from "@/lib/periodo-agenda";
import CarneLeaoForm from "@/components/CarneLeaoForm";
import { PLANOS } from "@/lib/planos";
import AvisoRecursoPago from "@/components/AvisoRecursoPago";
import { avisoDoArquivoCarneLeao } from "@/lib/receita-saude/tela-acompanhamento";
import { ambienteOuNull } from "@/lib/receita-saude/tela-config";

export default async function PaginaCarneLeao({ searchParams }) {
  const { data = hojeISO() } = await searchParams;
  const { inicio, fim } = calcularPeriodo("mes", data);

  // Sem linha de emissor o profissional está na exportação em arquivo: nada muda na tela.
  const [usuario, emissor, { elegiveis, semCpf, comRecibo }] = await Promise.all([
    buscarUsuarioAtual(),
    buscarEmissor(),
    listarPagamentosElegiveis({ dataInicio: inicio, dataFim: fim }),
  ]);

  if (!PLANOS[usuario.plano].temCarneLeao) {
    return <AvisoRecursoPago recurso="O Carnê-Leão" />;
  }

  // Só diz que os recibos estão saindo sozinhos se o emissor está mesmo ativo em produção; no sandbox
  // os recibos não valem e o arquivo continua sendo a declaração real.
  const avisoReceitaSaude = avisoDoArquivoCarneLeao({
    emissor,
    ambienteApi: ambienteOuNull(process.env.REBOTS_API_URL),
  });

  const anterior = deslocarData(data, "mes", -1);
  const proximo = deslocarData(data, "mes", 1);
  const rotulo = formatarRotuloPeriodo("mes", data, inicio, fim);
  const [ano, mes] = inicio.split("-");

  const porPagador = Object.values(
    elegiveis.reduce((acc, item) => {
      const chave = `${item.cpfPagador}|${item.cpfBeneficiario}`;
      if (!acc[chave]) {
        acc[chave] = {
          chave,
          cpfPagador: item.cpfPagador,
          cpfBeneficiario: item.cpfBeneficiario,
          pagadorNome: item.pagadorNome,
          pacienteNome: item.pacienteNome,
          pagamentos: [],
        };
      }
      acc[chave].pagamentos.push(item);
      return acc;
    }, {})
  );

  return (
    <div className="space-y-4">
      <h1 className="page-title">Carnê-Leão</h1>

      <div className="flex items-center gap-2">
        <Link href={`/carne-leao?data=${anterior}`} className="btn-outline px-3 py-1.5" aria-label="Mês anterior">
          ‹
        </Link>
        <Link href={`/carne-leao?data=${hojeISO()}`} className="btn-outline py-1.5">
          Hoje
        </Link>
        <Link href={`/carne-leao?data=${proximo}`} className="btn-outline px-3 py-1.5" aria-label="Próximo mês">
          ›
        </Link>
        <span className="text-sm font-bold text-navy ml-2">{rotulo}</span>
      </div>

      {avisoReceitaSaude === "automatico" && (
        <p className="text-sm text-yellow-800 bg-yellow-50 border border-yellow-200 rounded-lg px-4 py-2">
          Seus recibos estão sendo emitidos automaticamente; o arquivo serve só para conferência.{" "}
          <Link href="/receita-saude" className="underline font-semibold">
            Ver recibos do Receita Saúde
          </Link>
        </p>
      )}

      {avisoReceitaSaude === "teste" && (
        <p className="text-sm text-yellow-800 bg-yellow-50 border border-yellow-200 rounded-lg px-4 py-2">
          SANDBOX: os recibos de teste não têm validade fiscal; este arquivo continua sendo a declaração real.
        </p>
      )}

      {avisoReceitaSaude === "inativo" && (
        <p className="text-sm text-yellow-800 bg-yellow-50 border border-yellow-200 rounded-lg px-4 py-2">
          Você escolheu a emissão automática, mas ela ainda não está ativa.{" "}
          <Link href="/configuracoes/receita-saude" className="underline font-semibold">
            Veja a configuração
          </Link>
        </p>
      )}

      {comRecibo.length > 0 && (
        <p className="text-sm text-yellow-800 bg-yellow-50 border border-yellow-200 rounded-lg px-4 py-2">
          {comRecibo.length} pagamento(s) já têm recibo do Receita Saúde automático e ficaram fora da lista abaixo
          para não serem declarados duas vezes.
        </p>
      )}

      {!usuario.cpf && (
        <p className="text-sm text-yellow-800 bg-yellow-50 border border-yellow-200 rounded-lg px-4 py-2">
          Cadastre seu CPF em{" "}
          <Link href="/configuracoes/conta" className="underline font-semibold">
            Meus Dados
          </Link>{" "}
          antes de gerar o arquivo — ele é obrigatório no layout do Carnê-Leão.
        </p>
      )}

      {semCpf.length > 0 && (
        <p className="text-sm text-yellow-800 bg-yellow-50 border border-yellow-200 rounded-lg px-4 py-2">
          {semCpf.length} pagamento(s) não aparecem na lista abaixo por falta de CPF no cadastro do paciente ou
          responsável financeiro: {semCpf.map((p) => p.pacienteNome).join(", ")}.
        </p>
      )}

      {elegiveis.length === 0 ? (
        <p className="empty-state">Nenhum pagamento elegível para o Carnê-Leão neste mês.</p>
      ) : usuario.cpf ? (
        <CarneLeaoForm key={`${ano}-${mes}`} porPagador={porPagador} mes={mes} ano={ano} />
      ) : null}
    </div>
  );
}
