import test from "node:test";
import assert from "node:assert/strict";
import { agruparEmRecibos, linhaOcupadaPorRecibo } from "./agrupamento.js";

const OPCOES = { desdeData: "2027-01-01" };

// Linha fictícia no formato de resolverRecebimentoSessao (carne-leao.js).
function linha(extra = {}) {
  return {
    pagamentoId: 1,
    valor: 100,
    dataPagamento: "2027-01-10",
    dataAtendimento: "2027-01-05",
    pacienteNome: "Paciente Teste",
    pagadorNome: "Pagador Teste",
    cpfPagador: "11144477735",
    cpfBeneficiario: "52998224725",
    jaGerado: null,
    recebimentoId: 10,
    pacienteId: 20,
    reciboId: null,
    pagadorEmail: "pagador@example.com",
    pagadorTelefone: "11999990000",
    ...extra,
  };
}

test("duas linhas do mesmo recebimento e paciente viram um grupo, somado em centavos", () => {
  const { grupos } = agruparEmRecibos(
    [linha({ pagamentoId: 1, valor: 100.1 }), linha({ pagamentoId: 2, valor: 49.9 })],
    OPCOES
  );
  assert.equal(grupos.length, 1);
  assert.equal(grupos[0].valor, 150);
  assert.deepEqual(grupos[0].linhaIds, [1, 2]);
  assert.equal(grupos[0].recebimentoId, 10);
  assert.equal(grupos[0].pacienteId, 20);
});

test("a soma não carrega erro de ponto flutuante (0.1 + 0.2)", () => {
  const { grupos } = agruparEmRecibos(
    [linha({ pagamentoId: 1, valor: 0.1 }), linha({ pagamentoId: 2, valor: 0.2 })],
    OPCOES
  );
  assert.equal(grupos[0].valor, 0.3);
});

test("mesmo recebimento com pacientes diferentes gera dois grupos", () => {
  const { grupos } = agruparEmRecibos(
    [
      linha({ pagamentoId: 1, pacienteId: 20 }),
      linha({ pagamentoId: 2, pacienteId: 21, cpfBeneficiario: "11144477735" }),
    ],
    OPCOES
  );
  assert.equal(grupos.length, 2);
  assert.deepEqual(grupos.map((g) => g.pacienteId), [20, 21]);
  assert.deepEqual(grupos.map((g) => g.linhaIds), [[1], [2]]);
});

test("mesmo paciente em recebimentos diferentes gera dois grupos", () => {
  const { grupos } = agruparEmRecibos(
    [linha({ pagamentoId: 1, recebimentoId: 10 }), linha({ pagamentoId: 2, recebimentoId: 11 })],
    OPCOES
  );
  assert.equal(grupos.length, 2);
});

test("linha que já tem recibo (qualquer status) fica de fora", () => {
  const { grupos } = agruparEmRecibos(
    [linha({ pagamentoId: 1, reciboId: 7 }), linha({ pagamentoId: 2, recebimentoId: 11 })],
    OPCOES
  );
  assert.equal(grupos.length, 1);
  assert.deepEqual(grupos[0].linhaIds, [2]);
});

test("recibo na linha tira só a linha: a irmã do mesmo recebimento e paciente continua no grupo", () => {
  const { grupos } = agruparEmRecibos(
    [linha({ pagamentoId: 1, reciboId: 7 }), linha({ pagamentoId: 2, valor: 40 })],
    OPCOES
  );
  assert.equal(grupos.length, 1);
  assert.deepEqual(grupos[0].linhaIds, [2]);
  assert.equal(grupos[0].valor, 40);
});

test("linha já gerada no arquivo do Carnê-Leão fica de fora", () => {
  const { grupos } = agruparEmRecibos([linha({ jaGerado: "2027-01-02T00:00:00Z" })], OPCOES);
  assert.deepEqual(grupos, []);
});

test("pagamento anterior a desdeData fica de fora; na data exata entra", () => {
  const antes = agruparEmRecibos([linha({ dataPagamento: "2027-01-04" })], { desdeData: "2027-01-05" });
  assert.deepEqual(antes.grupos, []);
  const igual = agruparEmRecibos([linha({ dataPagamento: "2027-01-05" })], { desdeData: "2027-01-05" });
  assert.equal(igual.grupos.length, 1);
});

test("datasAtendimento traz as datas das sessões do grupo, na ordem das linhas", () => {
  const { grupos } = agruparEmRecibos(
    [
      linha({ pagamentoId: 1, dataAtendimento: "2027-01-12" }),
      linha({ pagamentoId: 2, dataAtendimento: "2027-01-05" }),
    ],
    OPCOES
  );
  assert.deepEqual(grupos[0].datasAtendimento, ["2027-01-12", "2027-01-05"]);
});

test("o grupo traz CPFs, nomes, contatos e a data do pagamento da primeira linha", () => {
  const { grupos } = agruparEmRecibos(
    [
      linha({ pagamentoId: 1, pagadorEmail: "primeiro@example.com", pagadorTelefone: "5511999990000" }),
      linha({ pagamentoId: 2, pagadorEmail: "segundo@example.com", pagadorTelefone: null }),
    ],
    OPCOES
  );
  assert.deepEqual(grupos[0], {
    recebimentoId: 10,
    pacienteId: 20,
    linhaIds: [1, 2],
    valor: 200,
    dataPagamento: "2027-01-10",
    datasAtendimento: ["2027-01-05", "2027-01-05"],
    cpfPagador: "11144477735",
    cpfBeneficiario: "52998224725",
    pagadorNome: "Pagador Teste",
    pagadorEmail: "primeiro@example.com",
    pagadorTelefone: "5511999990000",
  });
});

test("sem linhas devolve lista vazia, e a ordem dos grupos segue a da primeira linha de cada um", () => {
  assert.deepEqual(agruparEmRecibos([], OPCOES), { grupos: [] });
  const { grupos } = agruparEmRecibos(
    [
      linha({ pagamentoId: 1, recebimentoId: 12 }),
      linha({ pagamentoId: 2, recebimentoId: 11 }),
      linha({ pagamentoId: 3, recebimentoId: 12 }),
    ],
    OPCOES
  );
  assert.deepEqual(grupos.map((g) => g.recebimentoId), [12, 11]);
  assert.deepEqual(grupos[0].linhaIds, [1, 3]);
});

// --- linhaOcupadaPorRecibo: o arquivo do Carnê-Leão não repete o que a Rebots emitiu ---

test("recibo ativo (fila, processando, emitido, cancelando) prende a linha: fica fora do arquivo", () => {
  for (const reciboStatus of ["fila", "processando", "emitido", "cancelando"]) {
    assert.equal(linhaOcupadaPorRecibo({ reciboId: 7, reciboStatus }), true, reciboStatus);
  }
});

test("recibo com erro ou cancelado não prende a linha: o profissional pode exportá-la", () => {
  for (const reciboStatus of ["erro", "cancelado"]) {
    assert.equal(linhaOcupadaPorRecibo({ reciboId: 7, reciboStatus }), false, reciboStatus);
  }
});

test("linha sem recibo nunca é presa, mesmo com um status perdido na linha", () => {
  assert.equal(linhaOcupadaPorRecibo({ reciboId: null, reciboStatus: null }), false);
  assert.equal(linhaOcupadaPorRecibo({ reciboId: null, reciboStatus: "emitido" }), false);
  assert.equal(linhaOcupadaPorRecibo({ reciboId: undefined, reciboStatus: undefined }), false);
  assert.equal(linhaOcupadaPorRecibo({}), false);
});

test("recibo ligado mas com status que não deu para ler: conservador, a linha fica presa", () => {
  // Embed nulo (RLS, corrida entre a leitura da linha e a do recibo) ou status que o código
  // não conhece: errar para o lado de deixar a linha fora do arquivo custa uma conferência;
  // errar para o outro lado declara o mesmo pagamento duas vezes.
  assert.equal(linhaOcupadaPorRecibo({ reciboId: 7, reciboStatus: null }), true);
  assert.equal(linhaOcupadaPorRecibo({ reciboId: 7, reciboStatus: undefined }), true);
  assert.equal(linhaOcupadaPorRecibo({ reciboId: 7 }), true);
  assert.equal(linhaOcupadaPorRecibo({ reciboId: 7, reciboStatus: "" }), true);
  assert.equal(linhaOcupadaPorRecibo({ reciboId: 7, reciboStatus: "status_novo" }), true);
});

test("aceita a linha inteira de resolverRecebimentoSessao (campos a mais são ignorados)", () => {
  assert.equal(linhaOcupadaPorRecibo(linha({ reciboId: 7, reciboStatus: "emitido" })), true);
  assert.equal(linhaOcupadaPorRecibo(linha({ reciboId: 7, reciboStatus: "cancelado" })), false);
  assert.equal(linhaOcupadaPorRecibo(linha()), false);
});

test("recibo de sandbox não tem validade fiscal: não prende a linha, em nenhum status", () => {
  for (const reciboStatus of ["fila", "processando", "emitido", "cancelando", "erro", "cancelado"]) {
    assert.equal(linhaOcupadaPorRecibo({ reciboId: 7, reciboStatus, reciboAmbiente: "sandbox" }), false, reciboStatus);
  }
});

test("recibo de produção prende a linha como antes; o ambiente não solta erro nem cancelado", () => {
  assert.equal(linhaOcupadaPorRecibo({ reciboId: 7, reciboStatus: "emitido", reciboAmbiente: "producao" }), true);
  assert.equal(linhaOcupadaPorRecibo({ reciboId: 7, reciboStatus: "fila", reciboAmbiente: "producao" }), true);
  assert.equal(linhaOcupadaPorRecibo({ reciboId: 7, reciboStatus: "erro", reciboAmbiente: "producao" }), false);
  assert.equal(linhaOcupadaPorRecibo({ reciboId: 7, reciboStatus: "cancelado", reciboAmbiente: "producao" }), false);
});

test("ambiente que não veio ou desconhecido, com recibo ativo: conservador, a linha fica presa", () => {
  assert.equal(linhaOcupadaPorRecibo({ reciboId: 7, reciboStatus: "emitido", reciboAmbiente: null }), true);
  assert.equal(linhaOcupadaPorRecibo({ reciboId: 7, reciboStatus: "emitido", reciboAmbiente: undefined }), true);
  assert.equal(linhaOcupadaPorRecibo({ reciboId: 7, reciboStatus: "emitido", reciboAmbiente: "homologacao" }), true);
});

test("sem recibo, o ambiente solto na linha não muda nada", () => {
  assert.equal(linhaOcupadaPorRecibo({ reciboId: null, reciboStatus: null, reciboAmbiente: "producao" }), false);
});
