// Relatório de cobranças em aberto: um resumo com uma linha por cobrança, o
// total geral e a mesma mensagem que a tela da cobrança oferece para copiar.
import { listarNomes, nomesDosPacientes, paraCentavos, porDataEHorario, textoDeCobranca } from "./cobranca.js";
import { formatarMoeda } from "./formatar-moeda.js";

// O que montarCobrancaDoRelatorio precisa ler de cada Cobranca.
export const CAMPOS_DO_RELATORIO =
  "id, owner, paciente, valor_total, periodo_referencia, Paciente(nome), ResponsavelFinanceiro:responsavel_financeiro(nome, paciente_vinculado), CobrancaSessao(ativa, valor, Sessao(data, horario, paciente, Paciente(nome)))";

// Linha do banco no formato que textoDeCobranca espera.
export function montarCobrancaDoRelatorio(linha, chavePix = null) {
  const ativos = (linha.CobrancaSessao ?? []).filter((v) => v.ativa);
  return {
    id: Number(linha.id),
    paciente: { id: Number(linha.paciente) },
    nomes_pacientes: nomesDosPacientes(linha.Paciente?.nome, ativos),
    ResponsavelFinanceiro: linha.ResponsavelFinanceiro,
    chavePix,
    valor_total: Number(linha.valor_total),
    sessoes: ativos
      .map((v) => ({
        data: v.Sessao.data,
        horario: v.Sessao.horario,
        pacienteNome: v.Sessao.Paciente?.nome ?? null,
        valor: Number(v.valor),
      }))
      .sort(porDataEHorario),
  };
}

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

const linhaDoResumo = (item, i) => `${i + 1}) ${item.pacientes} - ${formatarMoeda(item.valor)}`;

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
    "RESUMO",
    ...relatorio.itens.map(linhaDoResumo),
    "",
    "MENSAGENS",
    ...relatorio.itens.flatMap((item, i) => [
      TRACO,
      linhaDoResumo(item, i),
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
