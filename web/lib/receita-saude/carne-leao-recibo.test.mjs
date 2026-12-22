// A exportação do Carnê-Leão (tela, arquivo manual e envio automático) não repete o que a Rebots
// emitiu. Roda web/lib/data/carne-leao.js de verdade, com um Supabase de mentira que devolve as
// linhas no formato do select (inclusive o embed Recibo), por baixo do alias "@/" de _alias-loader.mjs.
// O fake ignora os filtros da consulta (são do servidor): o que se prova aqui é o filtro em código.

import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register(new URL("./_alias-loader.mjs", import.meta.url));
const { listarPagamentosElegiveis, listarLinhasParaRecibo, buscarPagamentosPorIds, resolverRecebimentoSessao } =
  await import("../data/carne-leao.js");

const PERIODO = { dataInicio: "2027-01-01", dataFim: "2027-01-31" };
const DONO = "00000000-0000-4000-8000-000000000001";

// Linha de RecebimentoSessao no formato de SELECT_RECEBIMENTO_SESSAO (ids como string, como o
// PostgREST devolve bigint). `recibo`: { id, status } ou null; `embed: false` simula o embed que
// não veio (RLS) mesmo com recibo_receita_saude preenchido.
function linhaDoBanco({ id, recibo = null, embed = true, cpfBeneficiario = "52998224725" }) {
  return {
    id: String(id),
    valor_aplicado: 100,
    carne_leao_gerado_em: null,
    recebimento: String(1000 + id),
    recibo_receita_saude: recibo ? String(recibo.id) : null,
    Recibo: recibo && embed ? { status: recibo.status } : null,
    Recebimento: {
      data_recebimento: "2027-01-10",
      Cobranca: [],
      ResponsavelFinanceiro: {
        nome: "Pagador Teste",
        cpf_cnpj: "11144477735",
        email: "pagador@example.com",
        telefone: "11999990000",
        paciente_vinculado: null,
        Paciente: null,
      },
    },
    Sessao: {
      data: "2027-01-05",
      Paciente: {
        id: String(2000 + id),
        nome: "Paciente Teste",
        apelido: null,
        cpf: cpfBeneficiario,
        documento: "recibo",
        email: null,
        telefone: null,
      },
    },
  };
}

// Consulta encadeável que responde sempre as mesmas linhas, em páginas (range) ou aguardada direto.
function criarSupabase(linhas) {
  const consulta = {
    select: () => consulta,
    gte: () => consulta,
    lte: () => consulta,
    eq: () => consulta,
    in: () => consulta,
    is: () => consulta,
    order: () => consulta,
    range: (de, ate) => Promise.resolve({ data: linhas.slice(de, ate + 1), error: null }),
    then: (resolve, reject) => Promise.resolve({ data: linhas, error: null }).then(resolve, reject),
  };
  return {
    from(tabela) {
      assert.equal(tabela, "RecebimentoSessao");
      return consulta;
    },
  };
}

// 1 sem recibo | 2 emitido | 3 fila | 4 processando | 5 cancelando | 6 erro | 7 cancelado
// 8 recibo ligado mas embed ausente | 9 emitido e sem CPF do beneficiário
const BANCO = [
  linhaDoBanco({ id: 1 }),
  linhaDoBanco({ id: 2, recibo: { id: 502, status: "emitido" } }),
  linhaDoBanco({ id: 3, recibo: { id: 503, status: "fila" } }),
  linhaDoBanco({ id: 4, recibo: { id: 504, status: "processando" } }),
  linhaDoBanco({ id: 5, recibo: { id: 505, status: "cancelando" } }),
  linhaDoBanco({ id: 6, recibo: { id: 506, status: "erro" } }),
  linhaDoBanco({ id: 7, recibo: { id: 507, status: "cancelado" } }),
  linhaDoBanco({ id: 8, recibo: { id: 508, status: "emitido" }, embed: false }),
  linhaDoBanco({ id: 9, recibo: { id: 509, status: "emitido" }, cpfBeneficiario: "" }),
];

const ids = (lista) => lista.map((p) => p.pagamentoId);

test("resolverRecebimentoSessao devolve o status do recibo do embed, ou null sem ele", () => {
  assert.equal(resolverRecebimentoSessao(BANCO[1]).reciboStatus, "emitido");
  assert.equal(resolverRecebimentoSessao(BANCO[1]).reciboId, 502);
  assert.equal(resolverRecebimentoSessao(BANCO[0]).reciboStatus, null);
  assert.equal(resolverRecebimentoSessao(BANCO[0]).reciboId, null);
  assert.equal(resolverRecebimentoSessao(BANCO[7]).reciboStatus, null);
  assert.equal(resolverRecebimentoSessao(BANCO[7]).reciboId, 508);
});

test("a lista do arquivo traz só linhas sem recibo ativo; erro e cancelado continuam nela", async () => {
  const { elegiveis, semCpf, comRecibo } = await listarPagamentosElegiveis(PERIODO, {
    supabase: criarSupabase(BANCO),
    ownerId: DONO,
  });
  assert.deepEqual(ids(elegiveis), [1, 6, 7]);
  assert.deepEqual(ids(semCpf), []);
  // O que ficou de fora, com o motivo à mão da tela: ativos, o de embed ausente e o sem CPF.
  assert.deepEqual(ids(comRecibo), [2, 3, 4, 5, 8, 9]);
});

test("o envio automático (excluirJaGerados) também não recebe linha com recibo ativo", async () => {
  const { elegiveis } = await listarPagamentosElegiveis(PERIODO, {
    supabase: criarSupabase(BANCO),
    ownerId: DONO,
    excluirJaGerados: true,
  });
  assert.deepEqual(ids(elegiveis), [1, 6, 7]);
  assert.ok(!elegiveis.some((p) => p.reciboStatus === "emitido"));
});

test("o arquivo manual (por ids escolhidos na tela) descarta linha que ganhou recibo ativo", async () => {
  globalThis.__supabaseDeTeste = criarSupabase(BANCO);
  try {
    const pagamentos = await buscarPagamentosPorIds(
      BANCO.map((r) => Number(r.id)),
      PERIODO
    );
    assert.deepEqual(ids(pagamentos), [1, 6, 7]);
  } finally {
    delete globalThis.__supabaseDeTeste;
  }
});

test("sem ids a busca devolve vazio sem consultar o banco", async () => {
  assert.deepEqual(await buscarPagamentosPorIds([], PERIODO), []);
});

test("a criação de recibos continua vendo as linhas que já têm recibo (quem decide é o agrupamento)", async () => {
  const linhas = await listarLinhasParaRecibo(PERIODO, { supabase: criarSupabase(BANCO), ownerId: DONO });
  assert.deepEqual(ids(linhas), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
});
