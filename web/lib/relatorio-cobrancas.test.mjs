// Relatório com as mensagens de todas as cobranças em aberto e o total geral.
// Rodar com: node --test "lib/**/*.test.mjs"
import test from "node:test";
import assert from "node:assert/strict";
import { montarCobrancaDoRelatorio, relatorioDeCobrancas, relatorioEmTexto } from "./relatorio-cobrancas.js";
import { textoDeCobranca } from "./cobranca.js";

const sessao = (data, valor, pacienteNome) => ({ data, valor, pacienteNome });

// Paga o próprio paciente.
const alfa = {
  id: 1,
  paciente: { id: 10 },
  nomes_pacientes: ["Alfa Teste"],
  ResponsavelFinanceiro: { nome: "Alfa Teste", paciente_vinculado: 10 },
  valor_total: 0.1,
  sessoes: [sessao("2026-10-05", 0.1, "Alfa Teste")],
};
// Paga outra pessoa.
const beta = (id, data, valor) => ({
  id,
  paciente: { id: 20 },
  nomes_pacientes: ["Beta Teste"],
  ResponsavelFinanceiro: { nome: "Responsável Beta", paciente_vinculado: null },
  valor_total: valor,
  sessoes: [sessao(data, valor, "Beta Teste")],
});
// Cobrança conjunta, com nome acentuado para conferir a ordem alfabética.
const conjunta = {
  id: 4,
  paciente: { id: 30 },
  nomes_pacientes: ["Álvaro Teste", "Delta Teste"],
  ResponsavelFinanceiro: { nome: "Responsável Família", paciente_vinculado: null },
  valor_total: 200,
  sessoes: [sessao("2026-10-07", 90, "Álvaro Teste"), sessao("2026-10-08", 110, "Delta Teste")],
};

test("relatório: ordem por nome e, no mesmo nome, pela data", () => {
  const r = relatorioDeCobrancas([beta(3, "2026-11-03", 0.2), conjunta, beta(2, "2026-10-06", 80), alfa]);
  assert.deepEqual(r.itens.map((i) => i.id), [1, 4, 2, 3]);
  assert.equal(r.itens[1].pacientes, "Álvaro Teste e Delta Teste");
});

test("relatório: total geral somado em centavos", () => {
  const r = relatorioDeCobrancas([alfa, beta(2, "2026-10-06", 0.2)]);
  assert.equal(r.quantidade, 2);
  assert.equal(r.total, 0.3);
});

test("relatório: cada item leva a mesma mensagem da tela da cobrança, com a chave PIX", () => {
  const comChave = { ...alfa, chavePix: "pix@example.invalid" };
  const [item] = relatorioDeCobrancas([comChave]).itens;
  assert.equal(item.texto, textoDeCobranca(comChave, { chavePix: "pix@example.invalid" }));
});

test("relatório: diz quem paga só quando não é o próprio paciente", () => {
  const [a, b] = relatorioDeCobrancas([alfa, beta(2, "2026-10-06", 80)]).itens;
  assert.equal(a.pagador, null);
  assert.equal(b.pagador, "Responsável Beta");
});

test("relatório em texto: cabeçalho, blocos numerados e total no começo e no fim", () => {
  const r = relatorioDeCobrancas([alfa, beta(2, "2026-10-06", 80)]);
  const texto = relatorioEmTexto(r, { periodo: "Outubro/2026", geradoEm: "2026-12-05" });
  assert.match(texto, /^RELATÓRIO DE COBRANÇAS EM ABERTO\n/);
  assert.ok(texto.includes("Período: Outubro/2026"));
  assert.ok(texto.includes("Gerado em 05/12/2026"));
  assert.ok(texto.includes("1) Alfa Teste - R$ 0,10"));
  assert.ok(texto.includes("2) Beta Teste - R$ 80,00\nQuem paga: Responsável Beta"));
  assert.ok(texto.includes(r.itens[0].texto) && texto.includes(r.itens[1].texto));
  assert.equal(texto.split("VALOR TOTAL (2 cobranças): R$ 80,10").length, 3, "total no começo e no fim");
});

test("relatório em texto: uma cobrança no singular e o paciente filtrado no cabeçalho", () => {
  const texto = relatorioEmTexto(relatorioDeCobrancas([alfa]), {
    periodo: "Todos os meses",
    paciente: "Alfa Teste",
    geradoEm: "2026-12-05",
  });
  assert.ok(texto.includes("Paciente: Alfa Teste"));
  assert.ok(texto.includes("VALOR TOTAL (1 cobrança): R$ 0,10"));
});

test("relatório em texto: resumo no começo, uma linha por cobrança", () => {
  const r = relatorioDeCobrancas([alfa, beta(2, "2026-10-06", 80)]);
  const texto = relatorioEmTexto(r, { periodo: "Outubro/2026", geradoEm: "2026-12-05" });
  const quebra = String.fromCharCode(10);
  assert.ok(texto.includes(["RESUMO", "1) Alfa Teste - R$ 0,10", "2) Beta Teste - R$ 80,00", "", ""].join(quebra)));
  assert.ok(texto.indexOf("RESUMO") < texto.indexOf("Olá!"));
});

test("monta a cobrança do banco só com as sessões ativas, em ordem de data", () => {
  const vinculo = (ativa, data, valor, paciente, nome) => ({
    ativa,
    valor,
    Sessao: { data, horario: "09:00:00", paciente, Paciente: { nome } },
  });
  const cobranca = montarCobrancaDoRelatorio(
    {
      id: "7",
      paciente: "10",
      valor_total: "200.00",
      Paciente: { nome: "Alfa Teste" },
      ResponsavelFinanceiro: { nome: "Responsável Família", paciente_vinculado: null },
      CobrancaSessao: [
        vinculo(true, "2026-10-08", "110", 20, "Delta Teste"),
        vinculo(false, "2026-10-01", "999", 10, "Alfa Teste"),
        vinculo(true, "2026-10-07", "90", 10, "Alfa Teste"),
      ],
    },
    "pix@example.invalid",
  );
  assert.equal(cobranca.id, 7);
  assert.equal(cobranca.valor_total, 200);
  assert.equal(cobranca.chavePix, "pix@example.invalid");
  assert.deepEqual(cobranca.nomes_pacientes, ["Alfa Teste", "Delta Teste"]);
  assert.deepEqual(cobranca.sessoes.map((s) => [s.data, s.valor]), [["2026-10-07", 90], ["2026-10-08", 110]]);
});
