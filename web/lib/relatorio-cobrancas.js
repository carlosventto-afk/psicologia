// Relatório de cobranças em aberto: uma entrada por cobrança, com a mesma
// mensagem que a tela da cobrança oferece para copiar, e o total geral.
import { listarNomes, paraCentavos, textoDeCobranca } from "./cobranca.js";
import { formatarMoeda } from "./formatar-moeda.js";

const primeiraData = (c) => c.sessoes?.[0]?.data ?? "";

export function relatorioDeCobrancas(cobrancas) {
  const itens = (cobrancas ?? [])
    .map((c) => {
      const vinculado = c.ResponsavelFinanceiro?.paciente_vinculado;
      const pagaOProprio =
        (c.nomes_pacientes ?? []).length <= 1 && vinculado != null && Number(vinculado) === Number(c.paciente?.id);
      return {
        id: c.id,
        pacientes: listarNomes(c.nomes_pacientes ?? []) || "Paciente",
        pagador: pagaOProprio ? null : (c.ResponsavelFinanceiro?.nome ?? null),
        valor: Number(c.valor_total),
        data: primeiraData(c),
        texto: textoDeCobranca(c, { chavePix: c.chavePix }),
      };
    })
    .sort((a, b) => a.pacientes.localeCompare(b.pacientes, "pt-BR") || a.data.localeCompare(b.data) || a.id - b.id);

  return {
    itens,
    quantidade: itens.length,
    total: itens.reduce((soma, i) => soma + paraCentavos(i.valor), 0) / 100,
  };
}

export const rotuloDoTotal = ({ quantidade, total }) =>
  `VALOR TOTAL (${quantidade} ${quantidade === 1 ? "cobrança" : "cobranças"}): ${formatarMoeda(total)}`;

const TRACO = "-".repeat(40);

// periodo e paciente: o que foi filtrado, já por extenso. geradoEm: "YYYY-MM-DD".
export function relatorioEmTexto(relatorio, { periodo, paciente, geradoEm }) {
  const total = rotuloDoTotal(relatorio);
  return [
    "RELATÓRIO DE COBRANÇAS EM ABERTO",
    `Período: ${periodo}`,
    ...(paciente ? [`Paciente: ${paciente}`] : []),
    `Gerado em ${geradoEm.split("-").reverse().join("/")}`,
    "",
    total,
    "",
    ...relatorio.itens.flatMap((item, i) => [
      TRACO,
      `${i + 1}) ${item.pacientes} - ${formatarMoeda(item.valor)}`,
      ...(item.pagador ? [`Quem paga: ${item.pagador}`] : []),
      TRACO,
      item.texto,
      "",
    ]),
    TRACO,
    total,
    "",
  ].join("\n");
}
