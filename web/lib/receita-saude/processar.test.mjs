import test from "node:test";
import assert from "node:assert/strict";
import { processarProfissional } from "./processar.js";
import {
  OWNER,
  OUTRO_OWNER,
  HOJE,
  linha,
  reciboBase,
  emissorBase,
  clienteFalso,
  falha,
  logMudo,
  criarCenario,
  acessoLiberado,
} from "./_cenario.mjs";

const recibosDe = (c) => c.tabelas.ReciboReceitaSaude;

function deps(c, cliente, extra = {}) {
  return { cliente, listarLinhas: c.listarLinhas, hoje: HOJE, ambiente: "sandbox", log: logMudo, acessoPermitido: acessoLiberado, ...extra };
}

// ------------------------------------------------------------------ o que não faz nada

test("processarProfissional: modo exportação não cria nem envia nada", async () => {
  const c = criarCenario({
    linhas: [linha()],
    recibos: [reciboBase({ id: 5, recebimento: 99 })],
    emissores: [emissorBase({ modo: "exportacao" })],
  });
  const cliente = clienteFalso();

  const r = await processarProfissional(c.supabase, OWNER, deps(c, cliente));

  assert.deepEqual(r, { criados: 0, enviados: 0 });
  assert.equal(recibosDe(c).length, 1);
  assert.equal(recibosDe(c)[0].status, "fila");
  assert.equal(cliente.chamadas.emitir.length, 0);
  assert.equal(c.periodos.length, 0);
});

test("processarProfissional: sem emissor cadastrado não faz nada", async () => {
  const c = criarCenario({ linhas: [linha()], emissores: [] });
  const cliente = clienteFalso();

  assert.deepEqual(await processarProfissional(c.supabase, OWNER, deps(c, cliente)), { criados: 0, enviados: 0 });
  assert.equal(cliente.chamadas.emitir.length, 0);
});

test("processarProfissional: emissor com bloqueio não cria nem envia", async () => {
  const c = criarCenario({
    linhas: [linha()],
    recibos: [reciboBase({ id: 5, recebimento: 99 })],
    emissores: [emissorBase({ bloqueio_codigo: "31" })],
  });
  const cliente = clienteFalso();

  assert.deepEqual(await processarProfissional(c.supabase, OWNER, deps(c, cliente)), { criados: 0, enviados: 0 });
  assert.equal(recibosDe(c).length, 1);
  assert.equal(cliente.chamadas.emitir.length, 0);
});

test("processarProfissional: emissor ativado em outro ambiente não cria nem envia", async () => {
  const c = criarCenario({
    linhas: [linha()],
    recibos: [reciboBase({ id: 5, recebimento: 99 })],
    emissores: [emissorBase({ emissor_ambiente: "producao" })],
  });
  const cliente = clienteFalso();

  assert.deepEqual(await processarProfissional(c.supabase, OWNER, deps(c, cliente)), { criados: 0, enviados: 0 });
  assert.equal(recibosDe(c).length, 1);
  assert.equal(cliente.chamadas.emitir.length, 0);
});

// ------------------------------------------------------------------ acesso (R25)

// Tirar a liberação ou rebaixar o plano precisa parar a emissão automática e a cobrança do
// Receita Saúde: só as ações manuais passavam pelo porteiro (plano + liberado). Aqui vale para a
// criação E para o envio da fila, inclusive com `forcar` (que só pula a chave automática).
function cenarioComTrabalhoPendente(emissor = {}) {
  return criarCenario({
    linhas: [linha()],
    recibos: [reciboBase({ id: 5, recebimento: 99 })],
    emissores: [emissorBase(emissor)],
  });
}

function assertNadaFeito(c, cliente, r) {
  assert.deepEqual(r, { criados: 0, enviados: 0 });
  assert.equal(recibosDe(c).length, 1, "nada novo criado");
  assert.equal(recibosDe(c)[0].status, "fila", "o recibo da fila não é enviado");
  assert.equal(cliente.chamadas.emitir.length, 0, "a Rebots nunca é chamada");
  assert.equal(c.periodos.length, 0, "nem sequer lista as linhas de pagamento");
}

test("processarProfissional (R25): emissor sem liberação não cria nem envia nada, nem com forcar", async () => {
  for (const liberado of [false, null, undefined, "true", 1]) {
    for (const opcoes of [{}, { forcar: true }]) {
      const c = cenarioComTrabalhoPendente({ liberado });
      const cliente = clienteFalso();
      const r = await processarProfissional(c.supabase, OWNER, deps(c, cliente), opcoes);
      assertNadaFeito(c, cliente, r);
    }
  }
});

test("processarProfissional (R25): plano sem Carnê-Leão (predicado devolve false) não cria nem envia nada, nem com forcar", async () => {
  for (const opcoes of [{}, { forcar: true }]) {
    const c = cenarioComTrabalhoPendente();
    const cliente = clienteFalso();
    const chamadas = [];
    const acessoPermitido = async (owner, emissor) => {
      chamadas.push({ owner, liberado: emissor?.liberado });
      return false;
    };

    const r = await processarProfissional(c.supabase, OWNER, deps(c, cliente, { acessoPermitido }), opcoes);

    assertNadaFeito(c, cliente, r);
    assert.deepEqual(chamadas, [{ owner: OWNER, liberado: true }], "recebe o dono e o emissor lido");
  }
});

test("processarProfissional (R25): sem o predicado de acesso falha fechado (nada é criado nem enviado)", async () => {
  for (const opcoes of [{}, { forcar: true }]) {
    const c = cenarioComTrabalhoPendente();
    const cliente = clienteFalso();
    const r = await processarProfissional(c.supabase, OWNER, deps(c, cliente, { acessoPermitido: undefined }), opcoes);
    assertNadaFeito(c, cliente, r);
  }
});

test("processarProfissional (R25): predicado que devolve algo diferente de true nega; se lançar, nega e o erro vai para o log", async () => {
  for (const acessoPermitido of [async () => "sim", async () => undefined, async () => 1, async () => null]) {
    const c = cenarioComTrabalhoPendente();
    const cliente = clienteFalso();
    const r = await processarProfissional(c.supabase, OWNER, deps(c, cliente, { acessoPermitido }));
    assertNadaFeito(c, cliente, r);
  }

  const c = cenarioComTrabalhoPendente();
  const cliente = clienteFalso();
  const erros = [];
  const log = { error: (m) => erros.push(m) };
  const r = await processarProfissional(
    c.supabase,
    OWNER,
    deps(c, cliente, {
      log,
      acessoPermitido: async () => {
        throw new Error("banco caiu");
      },
    }),
  );
  assertNadaFeito(c, cliente, r);
  assert.equal(erros.length, 1);
  assert.match(erros[0], /banco caiu/);
});

test("processarProfissional (R25): com liberação e plano, cria e envia normalmente", async () => {
  const c = criarCenario({ linhas: [linha()], emissores: [emissorBase({ liberado: true })] });
  const cliente = clienteFalso();
  assert.deepEqual(await processarProfissional(c.supabase, OWNER, deps(c, cliente)), { criados: 1, enviados: 1 });
});

// ------------------------------------------------------------------ emissão automática x forçar

test("processarProfissional: emissao_automatica desligada sem forcar não cria recibo nenhum", async () => {
  const c = criarCenario({ linhas: [linha()], emissores: [emissorBase({ emissao_automatica: false })] });
  const cliente = clienteFalso();

  const r = await processarProfissional(c.supabase, OWNER, deps(c, cliente));

  assert.deepEqual(r, { criados: 0, enviados: 0 });
  assert.equal(recibosDe(c).length, 0);
  assert.equal(c.periodos.length, 0, "nem sequer lista as linhas de pagamento");
  assert.equal(cliente.chamadas.emitir.length, 0);
});

test("processarProfissional: emissao_automatica desligada ainda envia os recibos que já estão em fila (R18)", async () => {
  const c = criarCenario({
    linhas: [linha()],
    recibos: [reciboBase({ id: 5, recebimento: 99 })],
    emissores: [emissorBase({ emissao_automatica: false })],
  });
  const cliente = clienteFalso();

  const r = await processarProfissional(c.supabase, OWNER, deps(c, cliente));

  assert.deepEqual(r, { criados: 0, enviados: 1 });
  assert.equal(cliente.chamadas.emitir.length, 1);
  assert.equal(cliente.chamadas.emitir[0].receiptId, 5);
  assert.equal(recibosDe(c).length, 1, "nada novo criado");
  assert.equal(recibosDe(c)[0].status, "processando");
});

test("processarProfissional: forcar cria os recibos mesmo com emissao_automatica desligada e envia", async () => {
  const c = criarCenario({ linhas: [linha()], emissores: [emissorBase({ emissao_automatica: false })] });
  const cliente = clienteFalso();

  const r = await processarProfissional(c.supabase, OWNER, deps(c, cliente), { forcar: true });

  assert.deepEqual(r, { criados: 1, enviados: 1 });
  assert.equal(recibosDe(c).length, 1);
  assert.equal(cliente.chamadas.emitir.length, 1);
});

test("processarProfissional: forcar não passa por cima de modo, bloqueio nem ambiente do emissor", async () => {
  for (const emissor of [
    emissorBase({ modo: "exportacao" }),
    emissorBase({ bloqueio_codigo: "40" }),
    emissorBase({ emissor_ambiente: "producao" }),
  ]) {
    const c = criarCenario({ linhas: [linha()], emissores: [emissor] });
    const cliente = clienteFalso();
    const r = await processarProfissional(c.supabase, OWNER, deps(c, cliente), { forcar: true });
    assert.deepEqual(r, { criados: 0, enviados: 0 });
    assert.equal(recibosDe(c).length, 0);
    assert.equal(cliente.chamadas.emitir.length, 0);
  }
});

// ------------------------------------------------------------------ caso feliz

test("processarProfissional: caso feliz cria 1 recibo e chama emitir do cliente 1 vez", async () => {
  const c = criarCenario({ linhas: [linha()] });
  const cliente = clienteFalso();

  const r = await processarProfissional(c.supabase, OWNER, deps(c, cliente));

  assert.deepEqual(r, { criados: 1, enviados: 1 });
  assert.equal(recibosDe(c).length, 1);
  assert.equal(recibosDe(c)[0].status, "processando");
  assert.equal(cliente.chamadas.emitir.length, 1);
  assert.equal(cliente.chamadas.emitir[0].receiptId, recibosDe(c)[0].id);
  assert.equal(cliente.chamadas.emitir[0].issuerCode, "psiagente-teste-1");
  assert.deepEqual(c.periodos, [{ owner: OWNER, dataInicio: "2026-12-01", dataFim: HOJE }]);
});

test("processarProfissional: chamado de novo não duplica recibo nem reenvia o que já foi enviado", async () => {
  const c = criarCenario({ linhas: [linha()] });
  const cliente = clienteFalso();

  await processarProfissional(c.supabase, OWNER, deps(c, cliente));
  const r = await processarProfissional(c.supabase, OWNER, deps(c, cliente));

  assert.deepEqual(r, { criados: 0, enviados: 0 });
  assert.equal(recibosDe(c).length, 1);
  assert.equal(cliente.chamadas.emitir.length, 1);
});

// ------------------------------------------------------------------ nunca lança

test("processarProfissional: listarLinhas que lança resolve com { criados: 0, enviados: 0 }", async () => {
  const c = criarCenario({ linhas: [linha()] });
  const cliente = clienteFalso();
  const listarLinhas = async () => {
    throw new Error("banco fora do ar");
  };

  const r = await processarProfissional(c.supabase, OWNER, deps(c, cliente, { listarLinhas }));

  assert.deepEqual(r, { criados: 0, enviados: 0 });
  assert.equal(cliente.chamadas.emitir.length, 0);
});

test("processarProfissional: falha na criação não impede o envio do que já estava em fila", async () => {
  const c = criarCenario({ linhas: [linha()], recibos: [reciboBase({ id: 5, recebimento: 99 })] });
  const cliente = clienteFalso();
  const listarLinhas = async () => {
    throw new Error("banco fora do ar");
  };

  const r = await processarProfissional(c.supabase, OWNER, deps(c, cliente, { listarLinhas }));

  assert.deepEqual(r, { criados: 0, enviados: 1 });
  assert.equal(cliente.chamadas.emitir.length, 1);
});

test("processarProfissional: cliente que lança e banco que lança também resolvem sem erro", async () => {
  const c = criarCenario({ linhas: [linha()] });
  const clienteQueLanca = {
    emitir: async () => {
      throw new Error("rede caiu");
    },
  };
  // enviarRecibo trata o cliente que lança como falha passageira.
  const r1 = await processarProfissional(c.supabase, OWNER, deps(c, clienteQueLanca));
  assert.deepEqual(r1, { criados: 1, enviados: 0 });
  assert.equal(recibosDe(c)[0].status, "fila", "volta para a fila: a varredura repete");

  const bancoQuebrado = {
    from() {
      throw new Error("conexão perdida");
    },
  };
  const r2 = await processarProfissional(bancoQuebrado, OWNER, deps(c, clienteFalso()));
  assert.deepEqual(r2, { criados: 0, enviados: 0 });
});

// ------------------------------------------------------------------ envio

test("processarProfissional: só envia os recibos em fila do próprio profissional e do ambiente atual", async () => {
  const c = criarCenario({
    recibos: [
      reciboBase({ id: 1, recebimento: 10 }),
      reciboBase({ id: 2, recebimento: 11, owner: OUTRO_OWNER }),
      reciboBase({ id: 3, recebimento: 12, ambiente: "producao" }),
      reciboBase({ id: 4, recebimento: 13, status: "erro", erro_reenviavel: true }),
    ],
  });
  const cliente = clienteFalso();

  const r = await processarProfissional(c.supabase, OWNER, deps(c, cliente));

  assert.deepEqual(r, { criados: 0, enviados: 1 });
  assert.deepEqual(cliente.chamadas.emitir.map((x) => x.receiptId), [1]);
  assert.equal(recibosDe(c).find((x) => x.id === 4).status, "erro", "erro reenviável fica com o profissional");
});

test("processarProfissional: erro definitivo no envio não conta como enviado", async () => {
  const c = criarCenario({ recibos: [reciboBase({ id: 1 })] });
  const cliente = clienteFalso({ emitir: () => falha("validacao", "RECEIPT_ERROR_021", "recusado") });

  const r = await processarProfissional(c.supabase, OWNER, deps(c, cliente));

  assert.deepEqual(r, { criados: 0, enviados: 0 });
  assert.equal(recibosDe(c)[0].status, "erro");
});

test("processarProfissional: respeita opcoes.limite e para no primeiro envio adiado", async () => {
  const tres = [1, 2, 3].map((id) => reciboBase({ id, recebimento: 10 + id }));

  const limitado = criarCenario({ recibos: structuredClone(tres) });
  const c1 = clienteFalso();
  const r1 = await processarProfissional(limitado.supabase, OWNER, deps(limitado, c1), { limite: 2 });
  assert.deepEqual(r1, { criados: 0, enviados: 2 });
  assert.equal(c1.chamadas.emitir.length, 2);

  const fora = criarCenario({ recibos: structuredClone(tres) });
  const c2 = clienteFalso({ emitir: () => falha("temporario") });
  const r2 = await processarProfissional(fora.supabase, OWNER, deps(fora, c2));
  assert.deepEqual(r2, { criados: 0, enviados: 0 });
  assert.equal(c2.chamadas.emitir.length, 1, "Rebots fora do ar: não insiste nos demais");
  assert.ok(recibosDe(fora).every((x) => x.status === "fila"));
});
