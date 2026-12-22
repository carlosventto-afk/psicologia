import test from "node:test";
import assert from "node:assert/strict";
import { criarFakeSupabase } from "./_fake-supabase.mjs";
import {
  criarRecibosElegiveis,
  enviarRecibo,
  cancelarRecibo,
  reenviarCorrigido,
  emitirDeNovo,
} from "./emissao.js";

// Dados fictícios (o repositório é público).
const OWNER = "11111111-1111-4111-8111-111111111111";
const OUTRO_OWNER = "22222222-2222-4222-8222-222222222222";
const CPF_EMISSOR = "52998224725";
const CPF_PAGADOR = "11144477735";
const CPF_PACIENTE = "12345678909";
const HOJE = "2026-12-21";
const ATIVADO_EM = "2026-12-01T12:00:00.000Z";

// ------------------------------------------------------------------ fixtures

function linha(extra = {}) {
  return {
    pagamentoId: 1,
    valor: 100,
    dataPagamento: "2026-12-10",
    dataAtendimento: "2026-12-05",
    pacienteNome: "Paciente Teste",
    pagadorNome: "Pagador Teste",
    cpfPagador: CPF_PAGADOR,
    cpfBeneficiario: CPF_PACIENTE,
    jaGerado: null,
    recebimentoId: 10,
    pacienteId: 20,
    reciboId: null,
    pagadorEmail: "pagador@example.com",
    pagadorTelefone: "11999990000",
    ...extra,
  };
}

function recibo(extra = {}) {
  return {
    id: 1,
    owner: OWNER,
    recebimento: 10,
    paciente: 20,
    cpf_pagador: CPF_PAGADOR,
    cpf_beneficiario: CPF_PACIENTE,
    pagador_nome: "Pagador Teste",
    pagador_email: "pagador@example.com",
    pagador_telefone: "11999990000",
    valor: 100,
    data_pagamento: "2026-12-10",
    descricao: "Atendimento psicologico",
    ambiente: "sandbox",
    status: "fila",
    erro_codigo: null,
    erro_mensagem: null,
    erro_reenviavel: false,
    ultimo_erro: null,
    tentativas_envio: 0,
    tentativas_cancelamento: 0,
    motivo_cancelamento: null,
    ...extra,
  };
}

function emissorBase(extra = {}) {
  return {
    owner: OWNER,
    modo: "rebots",
    emissao_automatica: true,
    issuer_code: "psiagente-teste-1",
    emissor_ambiente: "sandbox",
    cpf_emissor: CPF_EMISSOR,
    emissor_ativo_em: ATIVADO_EM,
    ativado_em: ATIVADO_EM,
    bloqueio_codigo: null,
    ...extra,
  };
}

// Simula o índice único parcial recibo_ocupa_lugar (o fake só sabe chaves únicas totais):
// confere na hora de EXECUTAR o insert, que é quando o banco confere.
const OCUPAM = ["fila", "processando", "emitido", "cancelando"];
const ocupaLugar = (r) => OCUPAM.includes(r.status) || (r.status === "erro" && r.erro_reenviavel === true);

function comIndiceParcial(fake) {
  return {
    ...fake,
    from(nome) {
      const consulta = fake.from(nome);
      if (nome !== "ReciboReceitaSaude") return consulta;
      const original = consulta.executarInsert.bind(consulta);
      consulta.executarInsert = (tabela) => {
        for (const nova of consulta.novas) {
          const conflito = tabela.some(
            (l) =>
              ocupaLugar(l) &&
              ocupaLugar(nova) &&
              nova.recebimento != null &&
              l.recebimento === nova.recebimento &&
              l.paciente === nova.paciente
          );
          if (conflito) {
            return { data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "recibo_ocupa_lugar"' } };
          }
        }
        return original(tabela);
      };
      return consulta;
    },
  };
}

// Faz falhar a primeira atualização de RecebimentoSessao que aponta para um recibo (o
// vínculo); as seguintes (a compensação) funcionam.
function comFalhaNoVinculo(supabase) {
  let falhou = false;
  return {
    ...supabase,
    from(nome) {
      const consulta = supabase.from(nome);
      if (nome !== "RecebimentoSessao") return consulta;
      const original = consulta.executar.bind(consulta);
      consulta.executar = () => {
        if (!falhou && consulta.op === "update" && consulta.patch.recibo_receita_saude != null) {
          falhou = true;
          return { data: null, error: { code: "XX000", message: "falha simulada" } };
        }
        return original();
      };
      return consulta;
    },
  };
}

// `linhas` são as linhas de pagamento (formato de resolverRecebimentoSessao); o
// `reciboId` delas vive na tabela RecebimentoSessao, como no banco, e a listagem o lê de lá.
//
// R26: o envio reconfere as linhas do recibo (soma de valor_aplicado e data do Recebimento) antes de
// chamar a Rebots. Para os testes que só querem um recibo em fila válido, o cenário completa sozinho
// um recibo em fila que nenhuma linha referencia, com UMA linha do mesmo valor e da mesma data
// (`linhasDosRecibosEmFila: false` desliga; os testes de divergência passam as linhas à mão).
function cenario({ linhas = [], recibos = [], emissor = {}, ambiente = "sandbox", linhasDosRecibosEmFila = true } = {}) {
  const linhasDoBanco = linhas.map((l) => ({
    id: l.pagamentoId,
    recibo_receita_saude: l.reciboId ?? null,
    carne_leao_gerado_em: l.jaGerado ?? null,
    valor_aplicado: l.valor,
    recebimento: l.recebimentoId,
  }));
  const recebimentos = [];
  const garantirRecebimento = (id, data) => {
    if (id != null && !recebimentos.some((r) => r.id === id)) recebimentos.push({ id, data_recebimento: data });
  };
  for (const l of linhas) garantirRecebimento(l.recebimentoId, l.dataPagamento);
  if (linhasDosRecibosEmFila) {
    for (const r of recibos) {
      if (r.status !== "fila" || r.recebimento == null) continue;
      if (linhasDoBanco.some((l) => l.recibo_receita_saude === r.id)) continue;
      linhasDoBanco.push({
        id: 90000 + r.id,
        recibo_receita_saude: r.id,
        carne_leao_gerado_em: null,
        valor_aplicado: r.valor,
        recebimento: r.recebimento,
      });
      garantirRecebimento(r.recebimento, r.data_pagamento);
    }
  }
  const tabelas = {
    ReciboReceitaSaude: recibos,
    RecebimentoSessao: linhasDoBanco,
    Recebimento: recebimentos,
    ReceitaSaudeEmissor: [emissorBase(emissor)],
  };
  const supabase = comIndiceParcial(criarFakeSupabase(tabelas, { autoId: { ReciboReceitaSaude: "id" } }));
  const periodos = [];
  const listarLinhas = async (periodo) => {
    periodos.push(periodo);
    return linhas
      .map((l) => ({ ...l, reciboId: tabelas.RecebimentoSessao.find((r) => r.id === l.pagamentoId).recibo_receita_saude }))
      .filter((l) => l.dataPagamento >= periodo.dataInicio && l.dataPagamento <= periodo.dataFim);
  };
  const deps = { hoje: HOJE, ambiente, listarLinhas, emissor: tabelas.ReceitaSaudeEmissor[0] };
  return { tabelas, supabase, listarLinhas, periodos, deps };
}

// Cliente da Rebots falso: nunca lança (como o real) e registra as chamadas.
function clienteFalso({ emitir, cancelar } = {}) {
  const chamadas = { emitir: [], cancelar: [] };
  return {
    chamadas,
    async emitir(params) {
      chamadas.emitir.push(params);
      await Promise.resolve();
      return emitir ? emitir(params) : { ok: true, dados: {} };
    },
    async cancelar(params) {
      chamadas.cancelar.push(params);
      await Promise.resolve();
      return cancelar ? cancelar(params) : { ok: true, dados: {} };
    },
  };
}

const falha = (tipo, codigo = null, mensagem = `falha ${tipo}`) => ({ ok: false, tipo, status: 0, codigo, mensagem });

const recibosDe = (c) => c.tabelas.ReciboReceitaSaude;
const vinculos = (c) => c.tabelas.RecebimentoSessao.map((r) => [r.id, r.recibo_receita_saude]);

// Dois grupos válidos: (recebimento 10, paciente 20) com 2 linhas e (recebimento 11, paciente 21) com 1.
function doisGrupos() {
  return [
    linha({ pagamentoId: 1, valor: 100, dataAtendimento: "2026-12-05" }),
    linha({ pagamentoId: 2, valor: 50.5, dataAtendimento: "2026-12-12" }),
    linha({ pagamentoId: 3, valor: 80, recebimentoId: 11, pacienteId: 21, dataPagamento: "2026-12-11", pagadorNome: "Outro Pagador" }),
  ];
}

// ------------------------------------------------------------------ criarRecibosElegiveis

test("criarRecibosElegiveis: dois grupos válidos viram dois recibos em fila, com o snapshot e as linhas ligadas", async () => {
  const c = cenario({ linhas: doisGrupos() });
  const r = await criarRecibosElegiveis(c.supabase, OWNER, c.deps);

  assert.equal(recibosDe(c).length, 2);
  assert.deepEqual(r.criados, recibosDe(c).map((x) => x.id));
  assert.deepEqual(r.pendencias, []);
  assert.deepEqual(c.periodos, [{ dataInicio: "2026-12-01", dataFim: HOJE }]);

  const [a, b] = recibosDe(c);
  assert.deepEqual(
    { ...a },
    {
      id: a.id,
      owner: OWNER,
      recebimento: 10,
      paciente: 20,
      cpf_pagador: CPF_PAGADOR,
      cpf_beneficiario: CPF_PACIENTE,
      pagador_nome: "Pagador Teste",
      pagador_email: "pagador@example.com",
      pagador_telefone: "11999990000",
      valor: 150.5,
      data_pagamento: "2026-12-10",
      descricao: "Atendimentos psicologicos realizados em: 05/12/2026, 12/12/2026",
      ambiente: "sandbox",
      status: "fila",
    }
  );
  assert.equal(b.recebimento, 11);
  assert.equal(b.paciente, 21);
  assert.equal(b.descricao, "Atendimento psicologico");
  assert.equal(b.valor, 80);
  assert.deepEqual(vinculos(c), [[1, a.id], [2, a.id], [3, b.id]]);
});

test("criarRecibosElegiveis: o ambiente vem do contexto, não do emissor", async () => {
  const c = cenario({ linhas: [linha()], ambiente: "producao" });
  await criarRecibosElegiveis(c.supabase, OWNER, c.deps);
  assert.equal(recibosDe(c)[0].ambiente, "producao");
});

test("criarRecibosElegiveis: chamar de novo não cria nada (as linhas já têm recibo)", async () => {
  const c = cenario({ linhas: doisGrupos() });
  await criarRecibosElegiveis(c.supabase, OWNER, c.deps);
  const segunda = await criarRecibosElegiveis(c.supabase, OWNER, c.deps);
  assert.deepEqual(segunda, { criados: [], pendencias: [] });
  assert.equal(recibosDe(c).length, 2);
});

test("criarRecibosElegiveis: a descrição usa a montarDescricao de validacao.js (datas repetidas contam uma vez)", async () => {
  const c = cenario({
    linhas: [linha({ pagamentoId: 1, dataAtendimento: "2026-12-05" }), linha({ pagamentoId: 2, dataAtendimento: "2026-12-05" })],
  });
  await criarRecibosElegiveis(c.supabase, OWNER, c.deps);
  assert.equal(recibosDe(c)[0].descricao, "Atendimento psicologico");
});

test("criarRecibosElegiveis: pagador igual ao emissor não insere nada, vira pendência e a Rebots nunca é chamada", async () => {
  const cliente = clienteFalso();
  const c = cenario({ linhas: [linha({ cpfPagador: CPF_EMISSOR })] });
  const r = await criarRecibosElegiveis(c.supabase, OWNER, c.deps);

  assert.deepEqual(r.criados, []);
  assert.equal(r.pendencias.length, 1);
  assert.equal(r.pendencias[0].recebimentoId, 10);
  assert.equal(r.pendencias[0].pacienteId, 20);
  assert.match(r.pendencias[0].motivo, /pagador/i);
  assert.equal(recibosDe(c).length, 0);
  assert.deepEqual(c.supabase.operacoes, []);
  assert.equal(cliente.chamadas.emitir.length, 0);
  assert.deepEqual(vinculos(c), [[1, null]]);
});

test("criarRecibosElegiveis: um grupo inválido não impede os válidos", async () => {
  const c = cenario({
    linhas: [linha({ pagamentoId: 1, cpfPagador: "11111111111" }), linha({ pagamentoId: 2, recebimentoId: 11, pacienteId: 21 })],
  });
  const r = await criarRecibosElegiveis(c.supabase, OWNER, c.deps);
  assert.equal(r.criados.length, 1);
  assert.equal(recibosDe(c)[0].recebimento, 11);
  assert.equal(r.pendencias.length, 1);
  assert.equal(r.pendencias[0].recebimentoId, 10);
  assert.deepEqual(vinculos(c), [[1, null], [2, recibosDe(c)[0].id]]);
});

test("criarRecibosElegiveis: violação do índice único (23505) é ignorada sem lançar nem virar pendência", async () => {
  // Já existe um recibo ocupando (10, 20), mas as linhas ainda não apontam para ele.
  const c = cenario({ linhas: [linha()], recibos: [recibo({ id: 5, status: "processando" })] });
  const r = await criarRecibosElegiveis(c.supabase, OWNER, c.deps);
  assert.deepEqual(r, { criados: [], pendencias: [] });
  assert.equal(recibosDe(c).length, 1);
  assert.deepEqual(vinculos(c), [[1, null]]);
});

test("criarRecibosElegiveis: dois processos ao mesmo tempo criam cada recibo uma só vez", async () => {
  const c = cenario({ linhas: doisGrupos() });
  const [a, b] = await Promise.all([
    criarRecibosElegiveis(c.supabase, OWNER, c.deps),
    criarRecibosElegiveis(c.supabase, OWNER, c.deps),
  ]);
  assert.equal(recibosDe(c).length, 2);
  assert.deepEqual([...a.criados, ...b.criados].sort(), recibosDe(c).map((x) => x.id).sort());
  assert.deepEqual(a.pendencias, []);
  assert.deepEqual(b.pendencias, []);
  const donos = vinculos(c).map(([, recibo]) => recibo);
  assert.ok(donos.every((id) => id !== null));
});

test("criarRecibosElegiveis: só entram pagamentos a partir do dia de ativação em Brasília", async () => {
  // 02:00 UTC de 10/12 ainda é 23:00 de 09/12 em Brasília.
  const c = cenario({
    emissor: { ativado_em: "2026-12-10T02:00:00.000Z" },
    linhas: [
      linha({ pagamentoId: 1, dataPagamento: "2026-12-08" }),
      linha({ pagamentoId: 2, dataPagamento: "2026-12-09", recebimentoId: 11 }),
    ],
  });
  const r = await criarRecibosElegiveis(c.supabase, OWNER, c.deps);
  assert.deepEqual(c.periodos, [{ dataInicio: "2026-12-09", dataFim: HOJE }]);
  assert.equal(r.criados.length, 1);
  assert.equal(recibosDe(c)[0].recebimento, 11);
});

test("criarRecibosElegiveis (R14): CPF do emissor ausente ou inválido não cria nada e devolve uma pendência", async () => {
  for (const cpf of [null, "", "123", "11111111111", "52998224726"]) {
    const c = cenario({ linhas: [linha()], emissor: { cpf_emissor: cpf } });
    const r = await criarRecibosElegiveis(c.supabase, OWNER, { ...c.deps, emissor: c.tabelas.ReceitaSaudeEmissor[0] });
    assert.deepEqual(r, {
      criados: [],
      pendencias: [{ recebimentoId: null, pacienteId: null, motivo: "CPF do emissor ausente ou inválido" }],
    });
    assert.equal(recibosDe(c).length, 0, `cpf_emissor=${JSON.stringify(cpf)}`);
    assert.deepEqual(c.supabase.operacoes, []);
  }
});

test("criarRecibosElegiveis (R14): emissor sem data de ativação não cria nada e diz que não foi ativado", async () => {
  for (const ativado of [null, "", undefined, "não é data"]) {
    const c = cenario({ linhas: [linha()], emissor: { ativado_em: ativado } });
    const r = await criarRecibosElegiveis(c.supabase, OWNER, c.deps);
    assert.deepEqual(r.criados, []);
    assert.equal(r.pendencias.length, 1);
    assert.equal(r.pendencias[0].recebimentoId, null);
    assert.equal(r.pendencias[0].pacienteId, null);
    assert.match(r.pendencias[0].motivo, /ativad/i);
    assert.equal(recibosDe(c).length, 0);
  }
});

test("criarRecibosElegiveis (R14): se ligar as linhas falhar, apaga o recibo recém-criado e registra pendência", async () => {
  const c = cenario({ linhas: [linha()] });
  const r = await criarRecibosElegiveis(comFalhaNoVinculo(c.supabase), OWNER, c.deps);
  assert.deepEqual(r.criados, []);
  assert.equal(r.pendencias.length, 1);
  assert.equal(r.pendencias[0].recebimentoId, 10);
  assert.equal(r.pendencias[0].pacienteId, 20);
  assert.equal(recibosDe(c).length, 0, "o recibo órfão foi apagado");
  assert.deepEqual(vinculos(c), [[1, null]]);
});

test("criarRecibosElegiveis (R14): linha que outro processo já ligou entre a listagem e o vínculo também desfaz o recibo", async () => {
  const c = cenario({ linhas: [linha({ pagamentoId: 1 }), linha({ pagamentoId: 2 })] });
  // A listagem ainda viu as duas livres, mas a linha 2 acaba de ser ligada a outro recibo.
  const listagem = c.listarLinhas;
  c.deps.listarLinhas = async (periodo) => {
    const livres = await listagem(periodo);
    c.tabelas.RecebimentoSessao[1].recibo_receita_saude = 999;
    return livres;
  };
  const r = await criarRecibosElegiveis(c.supabase, OWNER, c.deps);
  assert.deepEqual(r.criados, []);
  assert.equal(r.pendencias.length, 1);
  assert.equal(recibosDe(c).length, 0);
  assert.deepEqual(vinculos(c), [[1, null], [2, 999]], "a linha 1 volta a ficar livre; a 2 continua no outro recibo");
});

// ------------------------------------------------------------------ enviarRecibo

test("enviarRecibo: ok deixa o recibo processando, tentativa 1, e chama emitir uma vez com o snapshot", async () => {
  const c = cenario({ recibos: [recibo({ valor: "150.50", descricao: "Atendimento psicologico" })] });
  const cliente = clienteFalso();
  const r = await enviarRecibo(c.supabase, cliente, 1);

  assert.equal(r, "enviado");
  assert.equal(recibosDe(c)[0].status, "processando");
  assert.equal(recibosDe(c)[0].tentativas_envio, 1);
  assert.equal(typeof recibosDe(c)[0].updated_at, "string");
  assert.deepEqual(cliente.chamadas.emitir, [
    {
      issuerCode: "psiagente-teste-1",
      receiptId: 1,
      payer: CPF_PAGADOR,
      beneficiary: CPF_PACIENTE,
      amount: 150.5,
      date: "2026-12-10",
      description: "Atendimento psicologico",
    },
  ]);
});

test("enviarRecibo: duas chamadas em paralelo chamam a Rebots uma vez só (reivindicação antes da chamada)", async () => {
  const c = cenario({ recibos: [recibo()] });
  const cliente = clienteFalso();
  const resultados = await Promise.all([enviarRecibo(c.supabase, cliente, 1), enviarRecibo(c.supabase, cliente, 1)]);
  assert.deepEqual([...resultados].sort(), ["enviado", "pulado"]);
  assert.equal(cliente.chamadas.emitir.length, 1);
  assert.equal(recibosDe(c)[0].tentativas_envio, 1);
});

test("enviarRecibo: temporário devolve o recibo para a fila e adia, sem desfazer o contador", async () => {
  const c = cenario({ recibos: [recibo()] });
  const r = await enviarRecibo(c.supabase, clienteFalso({ emitir: () => falha("temporario") }), 1);
  assert.equal(r, "adiado");
  assert.equal(recibosDe(c)[0].status, "fila");
  assert.equal(recibosDe(c)[0].tentativas_envio, 1);
});

test("enviarRecibo: auth (problema de plataforma) também volta para a fila e adia", async () => {
  const c = cenario({ recibos: [recibo()] });
  const r = await enviarRecibo(c.supabase, clienteFalso({ emitir: () => falha("auth", null, "token recusado") }), 1);
  assert.equal(r, "adiado");
  assert.equal(recibosDe(c)[0].status, "fila");
  assert.equal(recibosDe(c)[0].erro_mensagem, null, "problema de plataforma não é erro do recibo");
});

test("enviarRecibo: se o cliente lançar mesmo assim, trata como temporário (o receipt_id repetido é idempotente)", async () => {
  const c = cenario({ recibos: [recibo()] });
  const cliente = clienteFalso({
    emitir: () => {
      throw new Error("quebrou");
    },
  });
  assert.equal(await enviarRecibo(c.supabase, cliente, 1), "adiado");
  assert.equal(recibosDe(c)[0].status, "fila");
});

for (const tipo of ["validacao", "inexistente", "proibido"]) {
  test(`enviarRecibo: ${tipo} vira erro definitivo com código e mensagem`, async () => {
    const c = cenario({ recibos: [recibo()] });
    const r = await enviarRecibo(c.supabase, clienteFalso({ emitir: () => falha(tipo, "COD_X", "mensagem da Rebots") }), 1);
    assert.equal(r, "erro");
    const gravado = recibosDe(c)[0];
    assert.equal(gravado.status, "erro");
    assert.equal(gravado.erro_codigo, "COD_X");
    assert.equal(gravado.erro_mensagem, "mensagem da Rebots");
    assert.equal(gravado.erro_reenviavel, false);
  });
}

test("enviarRecibo: conflito RECEIPT_ERROR_023 (já recebido) deixa o recibo processando", async () => {
  const c = cenario({ recibos: [recibo()] });
  const r = await enviarRecibo(c.supabase, clienteFalso({ emitir: () => falha("conflito", "RECEIPT_ERROR_023") }), 1);
  assert.equal(r, "enviado");
  assert.equal(recibosDe(c)[0].status, "processando");
  assert.equal(recibosDe(c)[0].erro_codigo, null);
});

test("enviarRecibo (R14): outro conflito síncrono é erro definitivo", async () => {
  const c = cenario({ recibos: [recibo()] });
  const r = await enviarRecibo(c.supabase, clienteFalso({ emitir: () => falha("conflito", "RECEIPT_ERROR_999", "conflito estranho") }), 1);
  assert.equal(r, "erro");
  assert.equal(recibosDe(c)[0].status, "erro");
  assert.equal(recibosDe(c)[0].erro_codigo, "RECEIPT_ERROR_999");
  assert.equal(recibosDe(c)[0].erro_reenviavel, false);
});

test("enviarRecibo: o callback síncrono do sandbox não é sobrescrito quando a chamada devolve falha temporária", async () => {
  const c = cenario({ recibos: [recibo()] });
  const cliente = clienteFalso({
    emitir: () => {
      // O callback chega durante a chamada e já grava o resultado.
      recibosDe(c)[0].status = "emitido";
      return falha("temporario");
    },
  });
  await enviarRecibo(c.supabase, cliente, 1);
  assert.equal(recibosDe(c)[0].status, "emitido");
});

test("enviarRecibo: emissor em modo exportação, bloqueado, de outro ambiente ou inativo é pulado sem chamar a Rebots", async () => {
  const casos = {
    exportacao: { modo: "exportacao" },
    "bloqueio 31": { bloqueio_codigo: "31" },
    "ambiente diferente": { emissor_ambiente: "producao" },
    "emissor inativo": { emissor_ativo_em: null },
    "sem issuer_code": { issuer_code: null },
  };
  for (const [nome, emissor] of Object.entries(casos)) {
    const c = cenario({ recibos: [recibo()], emissor });
    const cliente = clienteFalso();
    assert.equal(await enviarRecibo(c.supabase, cliente, 1), "pulado", nome);
    assert.equal(cliente.chamadas.emitir.length, 0, nome);
    assert.equal(recibosDe(c)[0].status, "fila", nome);
    assert.equal(recibosDe(c)[0].tentativas_envio, 0, nome);
  }
});

test("enviarRecibo: sem emissor, recibo inexistente ou fora de fila é pulado", async () => {
  const semEmissor = cenario({ recibos: [recibo()] });
  semEmissor.tabelas.ReceitaSaudeEmissor.length = 0;
  assert.equal(await enviarRecibo(semEmissor.supabase, clienteFalso(), 1), "pulado");

  const c = cenario({ recibos: [recibo({ id: 1, status: "emitido" }), recibo({ id: 2, status: "processando", recebimento: 11 })] });
  const cliente = clienteFalso();
  assert.equal(await enviarRecibo(c.supabase, cliente, 99), "pulado");
  assert.equal(await enviarRecibo(c.supabase, cliente, 1), "pulado");
  assert.equal(await enviarRecibo(c.supabase, cliente, 2), "pulado");
  assert.equal(cliente.chamadas.emitir.length, 0);
});

test("enviarRecibo (R8): recibo cujo recebimento foi excluído vira erro definitivo e nunca é enviado", async () => {
  const c = cenario({ recibos: [recibo({ recebimento: null })] });
  const cliente = clienteFalso();
  const r = await enviarRecibo(c.supabase, cliente, 1);
  assert.equal(r, "erro");
  assert.equal(cliente.chamadas.emitir.length, 0);
  assert.equal(recibosDe(c)[0].status, "erro");
  assert.equal(recibosDe(c)[0].erro_mensagem, "O recebimento deste recibo foi excluído.");
  assert.equal(recibosDe(c)[0].erro_reenviavel, false);
  assert.equal(typeof recibosDe(c)[0].updated_at, "string");
});

// ------------------------------------------------------------------ cancelarRecibo

test("cancelarRecibo: de emitido vai para cancelando, conta a tentativa, guarda o motivo e chama cancelar", async () => {
  const c = cenario({ recibos: [recibo({ status: "emitido" })] });
  const cliente = clienteFalso();
  const r = await cancelarRecibo(c.supabase, cliente, 1, "Pagamento lançado por engano");

  assert.deepEqual(r, { ok: true });
  assert.equal(recibosDe(c)[0].status, "cancelando");
  assert.equal(recibosDe(c)[0].tentativas_cancelamento, 1);
  assert.equal(recibosDe(c)[0].motivo_cancelamento, "Pagamento lançado por engano");
  assert.equal(typeof recibosDe(c)[0].updated_at, "string");
  assert.deepEqual(cliente.chamadas.cancelar, [
    { issuerCode: "psiagente-teste-1", receiptId: 1, reason: "Pagamento lançado por engano" },
  ]);
});

test("cancelarRecibo: fora de emitido não faz nada", async () => {
  for (const status of ["fila", "processando", "erro", "cancelando", "cancelado"]) {
    const c = cenario({ recibos: [recibo({ status })] });
    const cliente = clienteFalso();
    const r = await cancelarRecibo(c.supabase, cliente, 1, "motivo");
    assert.equal(r.ok, false, status);
    assert.equal(typeof r.mensagem, "string", status);
    assert.equal(r.falha, undefined, `${status}: recusa da própria PsiAgente não é falha da Rebots`);
    assert.equal(cliente.chamadas.cancelar.length, 0, status);
    assert.equal(recibosDe(c)[0].status, status, status);
  }
  const inexistente = cenario({ recibos: [] });
  assert.equal((await cancelarRecibo(inexistente.supabase, clienteFalso(), 1, "motivo")).ok, false);
});

for (const tipo of ["temporario", "auth", "validacao", "conflito"]) {
  test(`cancelarRecibo: ${tipo} devolve o recibo a emitido com ultimo_erro e ok:false`, async () => {
    const c = cenario({ recibos: [recibo({ status: "emitido" })] });
    const recusa = falha(tipo, "COD_C", "não deu");
    const r = await cancelarRecibo(c.supabase, clienteFalso({ cancelar: () => recusa }), 1, "motivo");
    // `falha` leva o tipo ao chamador, que escolhe o texto do navegador; `mensagem` é o texto da Rebots.
    assert.deepEqual(r, { ok: false, mensagem: "não deu", falha: recusa });
    assert.equal(recibosDe(c)[0].status, "emitido");
    assert.equal(recibosDe(c)[0].ultimo_erro, "não deu");
    assert.equal(recibosDe(c)[0].tentativas_cancelamento, 1);
    assert.equal(recibosDe(c)[0].motivo_cancelamento, null, "não ficou cancelado: o motivo não permanece");
  });
}

test("cancelarRecibo: duas chamadas em paralelo chamam a Rebots uma vez só", async () => {
  const c = cenario({ recibos: [recibo({ status: "emitido" })] });
  const cliente = clienteFalso();
  const [a, b] = await Promise.all([
    cancelarRecibo(c.supabase, cliente, 1, "motivo"),
    cancelarRecibo(c.supabase, cliente, 1, "motivo"),
  ]);
  assert.deepEqual([a.ok, b.ok].sort(), [false, true]);
  assert.equal(cliente.chamadas.cancelar.length, 1);
  assert.equal(recibosDe(c)[0].tentativas_cancelamento, 1);
});

test("cancelarRecibo: o callback síncrono do sandbox não é sobrescrito quando a chamada devolve falha", async () => {
  const c = cenario({ recibos: [recibo({ status: "emitido" })] });
  const cliente = clienteFalso({
    cancelar: () => {
      recibosDe(c)[0].status = "cancelado";
      return falha("temporario");
    },
  });
  await cancelarRecibo(c.supabase, cliente, 1, "motivo");
  assert.equal(recibosDe(c)[0].status, "cancelado");
});

test("cancelarRecibo: emissor de outro ambiente ou sem issuer_code não chama a Rebots", async () => {
  for (const emissor of [{ emissor_ambiente: "producao" }, { issuer_code: null }]) {
    const c = cenario({ recibos: [recibo({ status: "emitido" })], emissor });
    const cliente = clienteFalso();
    const r = await cancelarRecibo(c.supabase, cliente, 1, "motivo");
    assert.equal(r.ok, false);
    assert.equal(cliente.chamadas.cancelar.length, 0);
    assert.equal(recibosDe(c)[0].status, "emitido");
  }
});

// ------------------------------------------------------------------ reenviarCorrigido

test("reenviarCorrigido: erro reenviável volta para fila com o mesmo id e os erros zerados", async () => {
  const c = cenario({
    recibos: [recibo({ id: 7, status: "erro", erro_reenviavel: true, erro_codigo: "31", erro_mensagem: "procuração", tentativas_envio: 1 })],
  });
  assert.deepEqual(await reenviarCorrigido(c.supabase, 7), { ok: true });
  const r = recibosDe(c)[0];
  assert.equal(r.id, 7);
  assert.equal(r.status, "fila");
  assert.equal(r.erro_codigo, null);
  assert.equal(r.erro_mensagem, null);
  assert.equal(r.erro_reenviavel, false);
  assert.equal(r.tentativas_envio, 1, "o contador de tentativas continua");
  assert.equal(typeof r.updated_at, "string");
});

test("reenviarCorrigido: zera alertada_em na MESMA gravação que devolve à fila (um novo erro do recibo volta a ser alertado)", async () => {
  const c = cenario({
    recibos: [recibo({ id: 7, status: "erro", erro_reenviavel: true, erro_codigo: "31", alertada_em: "2026-12-20T10:00:00.000Z" })],
  });
  assert.deepEqual(await reenviarCorrigido(c.supabase, 7), { ok: true });

  assert.equal(recibosDe(c)[0].status, "fila");
  assert.equal(recibosDe(c)[0].alertada_em, null);
  const gravacoes = c.supabase.operacoes.filter((o) => o.tabela === "ReciboReceitaSaude" && o.op === "update");
  assert.equal(gravacoes.length, 1, "uma gravação só: não há segunda escrita que possa falhar sozinha");
});

test("reenviarCorrigido: quem perde a corrida (recibo já fora de erro) não mexe em alertada_em", async () => {
  const alertada = "2026-12-20T10:00:00.000Z";
  const c = cenario({ recibos: [recibo({ id: 7, status: "emitido", alertada_em: alertada })] });
  const r = await reenviarCorrigido(c.supabase, 7);
  assert.equal(r.ok, false);
  assert.match(r.motivo, /mudou de estado/);
  assert.equal(recibosDe(c)[0].alertada_em, alertada);
});

test("reenviarCorrigido: só com erro reenviável", async () => {
  const casos = [
    recibo({ id: 1, status: "erro", erro_reenviavel: false, erro_codigo: "50" }),
    recibo({ id: 2, status: "emitido", recebimento: 11 }),
    recibo({ id: 3, status: "fila", recebimento: 12 }),
    recibo({ id: 4, status: "cancelado", recebimento: 13 }),
  ];
  const c = cenario({ recibos: casos });
  const antes = structuredClone(recibosDe(c));
  for (const id of [1, 2, 3, 4, 99]) {
    const r = await reenviarCorrigido(c.supabase, id);
    assert.equal(r.ok, false, `id ${id}`);
    assert.match(r.motivo, /mudou de estado/, `id ${id}`);
  }
  assert.deepEqual(recibosDe(c), antes);
});

// Um recibo em erro nunca chegou à emissão final da Rebots (o callback só marca as linhas quando
// emite com sucesso); se uma linha dele já está marcada, foi o arquivo do Carnê-Leão: reenviar
// declararia o mesmo pagamento duas vezes (arquivo e Rebots).
function cenarioDoArquivo({ marcadas = [1], reciboEmErro = {} } = {}) {
  return cenario({
    recibos: [recibo({ id: 7, status: "erro", erro_reenviavel: true, erro_codigo: "31", alertada_em: "2026-12-20T10:00:00.000Z", ...reciboEmErro })],
    linhas: [
      linha({ pagamentoId: 1, reciboId: 7, dataAtendimento: "2026-12-05", jaGerado: marcadas.includes(1) ? "2026-12-14T10:00:00.000Z" : null }),
      linha({ pagamentoId: 2, reciboId: 7, dataAtendimento: "2026-12-12", jaGerado: marcadas.includes(2) ? "2026-12-14T10:00:00.000Z" : null }),
    ],
  });
}

test("reenviarCorrigido: recusa, sem tocar no recibo, quando uma linha dele já entrou no arquivo do Carnê-Leão", async () => {
  for (const marcadas of [[1], [2], [1, 2]]) {
    const c = cenarioDoArquivo({ marcadas });
    const antes = structuredClone(recibosDe(c));
    const operacoesAntes = c.supabase.operacoes.length;

    const r = await reenviarCorrigido(c.supabase, 7);

    assert.equal(r.ok, false, `marcadas ${marcadas}`);
    assert.match(r.motivo, /já foi incluído no arquivo do Carnê-Leão/, `marcadas ${marcadas}`);
    assert.match(r.motivo, /duas vezes/);
    assert.match(r.motivo, /Desmarcar/);
    assert.deepEqual(recibosDe(c), antes, "o recibo continua em erro, com o alerta e os erros de antes");
    assert.equal(c.supabase.operacoes.length, operacoesAntes, "nenhuma escrita");
  }
});

test("reenviarCorrigido: sem linha marcada no arquivo, reenvia normalmente", async () => {
  const c = cenarioDoArquivo({ marcadas: [] });
  assert.deepEqual(await reenviarCorrigido(c.supabase, 7), { ok: true });
  assert.equal(recibosDe(c)[0].status, "fila");
  assert.equal(recibosDe(c)[0].alertada_em, null);
});

test("reenviarCorrigido: só contam as linhas DESTE recibo (marca de linha de outro recibo não impede)", async () => {
  const c = cenario({
    recibos: [recibo({ id: 7, status: "erro", erro_reenviavel: true }), recibo({ id: 8, status: "emitido", recebimento: 11, paciente: 21 })],
    linhas: [
      linha({ pagamentoId: 1, reciboId: 7 }),
      linha({ pagamentoId: 2, reciboId: 8, recebimentoId: 11, pacienteId: 21, jaGerado: "2026-12-14T10:00:00.000Z" }),
    ],
  });
  assert.deepEqual(await reenviarCorrigido(c.supabase, 7), { ok: true });
  assert.equal(recibosDe(c)[0].status, "fila");
});

test("reenviarCorrigido: recibo que o callback já emitiu (e marcou as linhas) é 'mudou de estado', não 'já no arquivo'", async () => {
  const c = cenarioDoArquivo({ reciboEmErro: { status: "emitido", erro_reenviavel: false } });
  const r = await reenviarCorrigido(c.supabase, 7);
  assert.equal(r.ok, false);
  assert.match(r.motivo, /mudou de estado/);
  assert.doesNotMatch(r.motivo, /Carnê-Leão/);
  assert.equal(recibosDe(c)[0].status, "emitido");
});

// ------------------------------------------------------------------ emitirDeNovo (R13)

// Recibo antigo (id 1) cobrindo as linhas 1 e 2; a linha 3 é de outro recebimento e outro recibo (id 2).
function cenarioDeNovo({ antigo = {}, linhas, emissor = {}, ambiente = "producao" } = {}) {
  return cenario({
    ambiente,
    emissor,
    recibos: [
      recibo({ id: 1, status: "cancelado", ...antigo }),
      recibo({ id: 2, status: "emitido", recebimento: 11, paciente: 21 }),
    ],
    linhas: linhas ?? [
      linha({ pagamentoId: 1, reciboId: 1, dataAtendimento: "2026-12-05", valor: 100 }),
      linha({ pagamentoId: 2, reciboId: 1, dataAtendimento: "2026-12-12", valor: 50.5, jaGerado: "2026-12-14T10:00:00Z" }),
      linha({ pagamentoId: 3, reciboId: 2, recebimentoId: 11, pacienteId: 21 }),
    ],
  });
}

test("emitirDeNovo: de cancelado cria outro recibo em fila, com o ambiente do contexto, e reaponta só as linhas do antigo", async () => {
  const c = cenarioDeNovo();
  const r = await emitirDeNovo(c.supabase, 1, c.deps);

  assert.equal(typeof r.novoId, "number");
  assert.notEqual(r.novoId, 1);
  const novo = recibosDe(c).find((x) => x.id === r.novoId);
  assert.equal(novo.status, "fila");
  assert.equal(novo.ambiente, "producao");
  assert.equal(novo.owner, OWNER);
  assert.equal(novo.recebimento, 10);
  assert.equal(novo.paciente, 20);
  assert.equal(novo.valor, 150.5);
  assert.equal(novo.descricao, "Atendimentos psicologicos realizados em: 05/12/2026, 12/12/2026");
  assert.deepEqual(vinculos(c), [[1, r.novoId], [2, r.novoId], [3, 2]]);
  assert.equal(recibosDe(c).find((x) => x.id === 1).status, "cancelado", "o antigo fica como histórico");
  assert.deepEqual(c.periodos, [{ dataInicio: "2026-12-10", dataFim: "2026-12-10" }]);
});

test("emitirDeNovo: de erro definitivo usa os CPFs ATUAIS do cadastro, não o snapshot errado", async () => {
  const c = cenarioDeNovo({
    antigo: { status: "erro", erro_reenviavel: false, erro_codigo: "50", cpf_pagador: "11111111111" },
    linhas: [
      linha({ pagamentoId: 1, reciboId: 1, dataAtendimento: "2026-12-05" }),
      linha({ pagamentoId: 2, reciboId: 1, dataAtendimento: "2026-12-12" }),
      linha({ pagamentoId: 3, reciboId: 2, recebimentoId: 11, pacienteId: 21 }),
    ],
  });
  const r = await emitirDeNovo(c.supabase, 1, c.deps);
  assert.equal(typeof r.novoId, "number");
  assert.equal(recibosDe(c).find((x) => x.id === r.novoId).cpf_pagador, CPF_PAGADOR);
});

test("emitirDeNovo: se o CPF continua errado no cadastro, não cria nada e explica", async () => {
  const c = cenarioDeNovo({
    antigo: { status: "erro", erro_reenviavel: false, erro_codigo: "50" },
    linhas: [
      linha({ pagamentoId: 1, reciboId: 1, cpfPagador: "11111111111" }),
      linha({ pagamentoId: 2, reciboId: 1, cpfPagador: "11111111111", dataAtendimento: "2026-12-12" }),
    ],
  });
  const r = await emitirDeNovo(c.supabase, 1, c.deps);
  assert.equal(r.novoId, null);
  assert.match(r.motivo, /CPF do pagador/);
  assert.equal(recibosDe(c).length, 2);
  assert.deepEqual(vinculos(c), [[1, 1], [2, 1]]);
});

// R24: o recibo em erro definitivo não segura a linha (só o callback de uma emissão marca as
// linhas), então a marca `carne_leao_gerado_em` de uma linha dele veio da exportação manual:
// emitir de novo declararia o mesmo pagamento duas vezes. No cancelado, quem marcou as linhas foi
// a própria emissão (callback), e a decisão da T8 de ignorar a marca continua valendo.
const MARCA_DO_ARQUIVO = "2026-12-14T10:00:00Z";
const linhasDoAntigo = (marcadas) => [
  linha({ pagamentoId: 1, reciboId: 1, dataAtendimento: "2026-12-05", jaGerado: marcadas.includes(1) ? MARCA_DO_ARQUIVO : null }),
  linha({ pagamentoId: 2, reciboId: 1, dataAtendimento: "2026-12-12", jaGerado: marcadas.includes(2) ? MARCA_DO_ARQUIVO : null }),
  linha({ pagamentoId: 3, reciboId: 2, recebimentoId: 11, pacienteId: 21 }),
];

test("emitirDeNovo (R24): recibo em erro definitivo com linha já no arquivo do Carnê-Leão é recusado, sem criar nada", async () => {
  for (const marcadas of [[1], [2], [1, 2]]) {
    const c = cenarioDeNovo({
      antigo: { status: "erro", erro_reenviavel: false, erro_codigo: "50" },
      linhas: linhasDoAntigo(marcadas),
    });
    const antes = structuredClone(recibosDe(c));
    const vinculosAntes = vinculos(c);
    const operacoesAntes = c.supabase.operacoes.length;

    const r = await emitirDeNovo(c.supabase, 1, c.deps);

    assert.equal(r.novoId, null, `marcadas ${marcadas}`);
    assert.match(r.motivo, /já foi incluído no arquivo do Carnê-Leão/);
    assert.match(r.motivo, /duas vezes/);
    assert.match(r.motivo, /Desmarcar/);
    assert.deepEqual(recibosDe(c), antes, "nenhum recibo novo e o antigo intacto");
    assert.deepEqual(vinculos(c), vinculosAntes);
    assert.equal(c.supabase.operacoes.length, operacoesAntes, "nenhuma escrita");
  }
});

test("emitirDeNovo (R24): recibo em erro definitivo sem linha no arquivo é refeito normalmente", async () => {
  const c = cenarioDeNovo({
    antigo: { status: "erro", erro_reenviavel: false, erro_codigo: "50" },
    linhas: linhasDoAntigo([]),
  });
  const r = await emitirDeNovo(c.supabase, 1, c.deps);
  assert.equal(typeof r.novoId, "number");
  assert.equal(recibosDe(c).length, 3);
});

test("emitirDeNovo (R24): só contam as linhas do recibo antigo (marca em linha de outro recibo não impede)", async () => {
  const c = cenarioDeNovo({
    antigo: { status: "erro", erro_reenviavel: false, erro_codigo: "50" },
    linhas: [
      linha({ pagamentoId: 1, reciboId: 1, dataAtendimento: "2026-12-05" }),
      linha({ pagamentoId: 3, reciboId: 2, recebimentoId: 11, pacienteId: 21, jaGerado: MARCA_DO_ARQUIVO }),
    ],
  });
  const r = await emitirDeNovo(c.supabase, 1, c.deps);
  assert.equal(typeof r.novoId, "number");
});

test("emitirDeNovo (R24): recibo cancelado com linha já no arquivo continua podendo ser refeito (o callback marcou as linhas)", async () => {
  const c = cenarioDeNovo({ antigo: { status: "cancelado" }, linhas: linhasDoAntigo([1, 2]) });
  const r = await emitirDeNovo(c.supabase, 1, c.deps);
  assert.equal(typeof r.novoId, "number");
  assert.equal(recibosDe(c).length, 3);
});

test("emitirDeNovo: só de erro definitivo ou cancelado; emitido, fila, processando, cancelando e erro reenviável dão null", async () => {
  const casos = [
    { status: "emitido" },
    { status: "fila" },
    { status: "processando" },
    { status: "cancelando" },
    { status: "erro", erro_reenviavel: true },
  ];
  for (const antigo of casos) {
    const c = cenarioDeNovo({ antigo });
    const antes = structuredClone(recibosDe(c));
    const r = await emitirDeNovo(c.supabase, 1, c.deps);
    assert.equal(r.novoId, null, JSON.stringify(antigo));
    assert.equal(typeof r.motivo, "string", JSON.stringify(antigo));
    assert.deepEqual(recibosDe(c), antes, JSON.stringify(antigo));
  }
  const c = cenarioDeNovo();
  assert.equal((await emitirDeNovo(c.supabase, 99, c.deps)).novoId, null);
});

test("emitirDeNovo: clique duplo cria um recibo só (o índice único segura o segundo)", async () => {
  const c = cenarioDeNovo();
  const [a, b] = await Promise.all([emitirDeNovo(c.supabase, 1, c.deps), emitirDeNovo(c.supabase, 1, c.deps)]);
  const ids = [a.novoId, b.novoId];
  assert.equal(ids.filter((id) => id !== null).length, 1);
  assert.equal(recibosDe(c).length, 3);
  const novoId = ids.find((id) => id !== null);
  assert.deepEqual(vinculos(c), [[1, novoId], [2, novoId], [3, 2]]);
});

test("emitirDeNovo: depois de refeito, pedir de novo para o antigo não cria outro (as linhas já são do novo)", async () => {
  const c = cenarioDeNovo();
  const primeiro = await emitirDeNovo(c.supabase, 1, c.deps);
  const segundo = await emitirDeNovo(c.supabase, 1, c.deps);
  assert.equal(typeof primeiro.novoId, "number");
  assert.equal(segundo.novoId, null);
  assert.equal(recibosDe(c).length, 3);
});

test("emitirDeNovo: recebimento excluído, sem linhas ou emissor de outro dono dão null com motivo", async () => {
  const semRecebimento = cenarioDeNovo({ antigo: { recebimento: null } });
  const r1 = await emitirDeNovo(semRecebimento.supabase, 1, semRecebimento.deps);
  assert.equal(r1.novoId, null);
  assert.match(r1.motivo, /excluíd/);

  const semLinhas = cenarioDeNovo({ linhas: [linha({ pagamentoId: 3, reciboId: 2, recebimentoId: 11, pacienteId: 21 })] });
  const r2 = await emitirDeNovo(semLinhas.supabase, 1, semLinhas.deps);
  assert.equal(r2.novoId, null);
  assert.equal(typeof r2.motivo, "string");

  const outroDono = cenarioDeNovo();
  const r3 = await emitirDeNovo(outroDono.supabase, 1, { ...outroDono.deps, emissor: emissorBase({ owner: OUTRO_OWNER }) });
  assert.equal(r3.novoId, null);
  assert.equal(recibosDe(outroDono).length, 2);
});

test("emitirDeNovo: CPF do emissor ausente ou inválido não cria nada", async () => {
  const c = cenarioDeNovo();
  const r = await emitirDeNovo(c.supabase, 1, { ...c.deps, emissor: emissorBase({ cpf_emissor: "" }) });
  assert.equal(r.novoId, null);
  assert.match(r.motivo, /emissor/);
  assert.equal(recibosDe(c).length, 2);
});

test("emitirDeNovo: se reapontar as linhas falhar, apaga o recibo novo e devolve as linhas ao antigo", async () => {
  const c = cenarioDeNovo();
  const r = await emitirDeNovo(comFalhaNoVinculo(c.supabase), 1, c.deps);
  assert.equal(r.novoId, null);
  assert.equal(typeof r.motivo, "string");
  assert.equal(recibosDe(c).length, 2);
  assert.deepEqual(vinculos(c), [[1, 1], [2, 1], [3, 2]]);
});

// ------------------------------------------------------------------ erros de banco (nada de engolir)

// Faz falhar com erro de banco as operações de `tabela`/`op` que casam com `quando` (uma
// vez, por padrão); as seguintes funcionam. A mensagem simulada serve para provar que o
// log só leva o código, nunca o texto do banco (que pode trazer valores de colunas).
const MENSAGEM_DO_BANCO = "valor-secreto-do-banco";
function comFalhaDeBanco(supabase, { tabela, op, quando = () => true, vezes = 1 }) {
  let restantes = vezes;
  return {
    ...supabase,
    from(nome) {
      const consulta = supabase.from(nome);
      if (nome !== tabela) return consulta;
      const original = consulta.executar.bind(consulta);
      consulta.executar = () => {
        if (restantes > 0 && consulta.op === op && quando(consulta)) {
          restantes -= 1;
          return { data: null, error: { code: "XX000", message: MENSAGEM_DO_BANCO } };
        }
        return original();
      };
      return consulta;
    },
  };
}

function capturarErros(t) {
  const linhas = [];
  t.mock.method(console, "error", (...partes) => linhas.push(partes.map(String).join(" ")));
  return linhas;
}

function assertLogDeBanco(erros, quantos = 1) {
  assert.ok(erros.length >= quantos, `esperava pelo menos ${quantos} log(s) de erro, veio ${erros.length}`);
  assert.ok(erros.every((l) => l.includes("[receita-saude/emissao]")), erros.join(" | "));
  assert.ok(erros.some((l) => l.includes("XX000")), "o código do banco aparece no log");
  assert.ok(erros.every((l) => !l.includes(MENSAGEM_DO_BANCO)), "o texto do banco não vai para o log");
}

const falhaNaRebots = (tipo = "validacao") => falha(tipo, "ISSUE_ERROR_99", "CPF recusado pela Receita");

test("enviarRecibo: erro de banco ao ler o recibo adia (fila intacta) e registra, sem virar 'não encontrado'", async (t) => {
  const erros = capturarErros(t);
  const c = cenario({ recibos: [recibo()] });
  const cliente = clienteFalso();
  const supabase = comFalhaDeBanco(c.supabase, { tabela: "ReciboReceitaSaude", op: "select" });

  assert.equal(await enviarRecibo(supabase, cliente, 1), "adiado");

  assert.equal(cliente.chamadas.emitir.length, 0);
  assert.equal(recibosDe(c)[0].status, "fila");
  assert.equal(recibosDe(c)[0].tentativas_envio, 0);
  assertLogDeBanco(erros);
});

test("enviarRecibo: erro de banco ao ler o emissor adia (não 'pulado' nem erro) e registra", async (t) => {
  const erros = capturarErros(t);
  const c = cenario({ recibos: [recibo()] });
  const cliente = clienteFalso();
  const supabase = comFalhaDeBanco(c.supabase, { tabela: "ReceitaSaudeEmissor", op: "select" });

  assert.equal(await enviarRecibo(supabase, cliente, 1), "adiado");

  assert.equal(cliente.chamadas.emitir.length, 0);
  assert.equal(recibosDe(c)[0].status, "fila");
  assertLogDeBanco(erros);
});

test("enviarRecibo: erro de banco ao reivindicar adia sem chamar a Rebots e deixa o recibo na fila", async (t) => {
  const erros = capturarErros(t);
  const c = cenario({ recibos: [recibo()] });
  const cliente = clienteFalso();
  const supabase = comFalhaDeBanco(c.supabase, {
    tabela: "ReciboReceitaSaude",
    op: "update",
    quando: (q) => q.patch.status === "processando",
  });

  assert.equal(await enviarRecibo(supabase, cliente, 1), "adiado");

  assert.equal(cliente.chamadas.emitir.length, 0);
  assert.equal(recibosDe(c)[0].status, "fila");
  assert.equal(recibosDe(c)[0].tentativas_envio, 0);
  assertLogDeBanco(erros);
});

test("enviarRecibo: erro de banco ao marcar 'recebimento excluído' não grava erro definitivo: adia", async (t) => {
  const erros = capturarErros(t);
  const c = cenario({ recibos: [recibo({ recebimento: null })] });
  const cliente = clienteFalso();
  const supabase = comFalhaDeBanco(c.supabase, {
    tabela: "ReciboReceitaSaude",
    op: "update",
    quando: (q) => q.patch.status === "erro",
  });

  assert.equal(await enviarRecibo(supabase, cliente, 1), "adiado");

  assert.equal(recibosDe(c)[0].status, "fila", "continua na fila, repetível");
  assert.equal(recibosDe(c)[0].erro_mensagem, null);
  assertLogDeBanco(erros);
});

test("enviarRecibo: falha passageira da Rebots e erro de banco ao devolver para a fila: continua 'adiado' e o log diz que ficou processando", async (t) => {
  const erros = capturarErros(t);
  const c = cenario({ recibos: [recibo()] });
  const supabase = comFalhaDeBanco(c.supabase, {
    tabela: "ReciboReceitaSaude",
    op: "update",
    quando: (q) => q.patch.status === "fila",
  });

  assert.equal(await enviarRecibo(supabase, clienteFalso({ emitir: () => falha("temporario") }), 1), "adiado");

  assert.equal(recibosDe(c)[0].status, "processando", "a volta para a fila falhou");
  assertLogDeBanco(erros);
  assert.ok(erros.some((l) => /processando/.test(l)), erros.join(" | "));
});

test("enviarRecibo: recusa definitiva da Rebots mas o banco falha ao gravar o erro: não vira 'erro'; volta para a fila e adia", async (t) => {
  const erros = capturarErros(t);
  const c = cenario({ recibos: [recibo()] });
  const supabase = comFalhaDeBanco(c.supabase, {
    tabela: "ReciboReceitaSaude",
    op: "update",
    quando: (q) => q.patch.status === "erro",
  });

  assert.equal(await enviarRecibo(supabase, clienteFalso({ emitir: () => falhaNaRebots() }), 1), "adiado");

  assert.equal(recibosDe(c)[0].status, "fila", "ficou repetível");
  assert.equal(recibosDe(c)[0].erro_mensagem, null, "nenhum erro definitivo gravado");
  assertLogDeBanco(erros);
});

test("enviarRecibo: recusa definitiva, e o banco falha também ao gravar o erro e ao voltar para a fila: adia e registra as duas falhas", async (t) => {
  const erros = capturarErros(t);
  const c = cenario({ recibos: [recibo()] });
  const supabase = comFalhaDeBanco(c.supabase, {
    tabela: "ReciboReceitaSaude",
    op: "update",
    quando: (q) => q.patch.status === "erro" || q.patch.status === "fila",
    vezes: 2,
  });

  assert.equal(await enviarRecibo(supabase, clienteFalso({ emitir: () => falhaNaRebots() }), 1), "adiado");

  assert.equal(recibosDe(c)[0].status, "processando");
  assertLogDeBanco(erros, 2);
});

test("enviarRecibo: sem erro de banco, nada vai para o log de erros", async (t) => {
  const erros = capturarErros(t);
  const c = cenario({ recibos: [recibo()] });
  assert.equal(await enviarRecibo(c.supabase, clienteFalso(), 1), "enviado");
  assert.equal(await enviarRecibo(c.supabase, clienteFalso(), 999), "pulado", "recibo que não existe de verdade continua 'pulado'");
  assert.deepEqual(erros, []);
});

test("cancelarRecibo: erro de banco ao ler o recibo ou o emissor diz para tentar de novo (não 'não encontrado') e registra", async (t) => {
  for (const tabela of ["ReciboReceitaSaude", "ReceitaSaudeEmissor"]) {
    const erros = capturarErros(t);
    const c = cenario({ recibos: [recibo({ status: "emitido" })] });
    const cliente = clienteFalso();
    const supabase = comFalhaDeBanco(c.supabase, { tabela, op: "select" });

    const r = await cancelarRecibo(supabase, cliente, 1, "motivo");

    assert.equal(r.ok, false, tabela);
    assert.match(r.mensagem, /tente novamente/i, tabela);
    assert.doesNotMatch(r.mensagem, /não encontrado|não está ativo/i, tabela);
    assert.equal(cliente.chamadas.cancelar.length, 0);
    assert.equal(recibosDe(c)[0].status, "emitido");
    assertLogDeBanco(erros);
    t.mock.restoreAll();
  }
});

test("cancelarRecibo: erro de banco ao reivindicar não chama a Rebots e deixa o recibo emitido", async (t) => {
  const erros = capturarErros(t);
  const c = cenario({ recibos: [recibo({ status: "emitido" })] });
  const cliente = clienteFalso();
  const supabase = comFalhaDeBanco(c.supabase, {
    tabela: "ReciboReceitaSaude",
    op: "update",
    quando: (q) => q.patch.status === "cancelando",
  });

  const r = await cancelarRecibo(supabase, cliente, 1, "motivo");

  assert.equal(r.ok, false);
  assert.match(r.mensagem, /tente novamente/i);
  assert.equal(cliente.chamadas.cancelar.length, 0);
  assert.equal(recibosDe(c)[0].status, "emitido");
  assertLogDeBanco(erros);
});

test("cancelarRecibo: a Rebots recusa e o banco falha ao voltar para emitido: devolve o erro original e registra que ficou cancelando", async (t) => {
  const erros = capturarErros(t);
  const c = cenario({ recibos: [recibo({ status: "emitido" })] });
  const supabase = comFalhaDeBanco(c.supabase, {
    tabela: "ReciboReceitaSaude",
    op: "update",
    quando: (q) => q.patch.status === "emitido",
  });

  const recusa = falha("temporario", null, "Rebots fora do ar");
  const r = await cancelarRecibo(supabase, clienteFalso({ cancelar: () => recusa }), 1, "motivo");

  assert.deepEqual(r, { ok: false, mensagem: "Rebots fora do ar", falha: recusa }, "o erro original não é escondido");
  assert.equal(recibosDe(c)[0].status, "cancelando");
  assertLogDeBanco(erros);
  assert.ok(erros.some((l) => /cancelando/.test(l)), erros.join(" | "));
});

test("reenviarCorrigido: erro de banco lança (não vira 'mudou de estado')", async () => {
  const c = cenario({ recibos: [recibo({ status: "erro", erro_reenviavel: true })] });
  const supabase = comFalhaDeBanco(c.supabase, { tabela: "ReciboReceitaSaude", op: "update" });

  await assert.rejects(
    () => reenviarCorrigido(supabase, 1),
    (erro) => {
      assert.match(erro.message, /XX000/);
      assert.doesNotMatch(erro.message, new RegExp(MENSAGEM_DO_BANCO));
      return true;
    },
  );
  assert.equal(recibosDe(c)[0].status, "erro");
});

test("reenviarCorrigido: erro de banco ao conferir as linhas lança (não vira 'já no arquivo' nem 'mudou de estado') e nada é gravado", async () => {
  const c = cenarioDoArquivo({ marcadas: [] });
  const supabase = comFalhaDeBanco(c.supabase, { tabela: "RecebimentoSessao", op: "select" });
  const antes = structuredClone(recibosDe(c));

  await assert.rejects(
    () => reenviarCorrigido(supabase, 7),
    (erro) => {
      assert.match(erro.message, /XX000/);
      assert.doesNotMatch(erro.message, new RegExp(MENSAGEM_DO_BANCO));
      return true;
    },
  );
  assert.deepEqual(recibosDe(c), antes);
});

test("emitirDeNovo: erro de banco ao ler o recibo antigo pede para tentar de novo (não 'não encontrado') e registra", async (t) => {
  const erros = capturarErros(t);
  const c = cenarioDeNovo();
  const supabase = comFalhaDeBanco(c.supabase, { tabela: "ReciboReceitaSaude", op: "select" });

  const r = await emitirDeNovo(supabase, 1, c.deps);

  assert.equal(r.novoId, null);
  assert.match(r.motivo, /tente novamente/i);
  assert.doesNotMatch(r.motivo, /não encontrado/i);
  assert.equal(recibosDe(c).length, 2);
  assertLogDeBanco(erros);
});

test("emitirDeNovo (R24): erro de banco ao conferir as linhas do arquivo pede para tentar de novo, não cria nada e registra", async (t) => {
  const erros = capturarErros(t);
  const c = cenarioDeNovo({
    antigo: { status: "erro", erro_reenviavel: false, erro_codigo: "50" },
    linhas: linhasDoAntigo([]),
  });
  const supabase = comFalhaDeBanco(c.supabase, { tabela: "RecebimentoSessao", op: "select" });

  const r = await emitirDeNovo(supabase, 1, c.deps);

  assert.equal(r.novoId, null);
  assert.match(r.motivo, /tente novamente/i);
  assert.equal(recibosDe(c).length, 2);
  assert.deepEqual(vinculos(c), [[1, 1], [2, 1], [3, 2]]);
  assertLogDeBanco(erros);
});

test("criarRecibosElegiveis: vínculo falha e a compensação também (linhas não soltas): registra, mantém o motivo original e não apaga o recibo", async (t) => {
  const erros = capturarErros(t);
  const c = cenario({ linhas: [linha()] });
  const supabase = comFalhaDeBanco(c.supabase, { tabela: "RecebimentoSessao", op: "update", vezes: 2 });

  const r = await criarRecibosElegiveis(supabase, OWNER, c.deps);

  assert.deepEqual(r.criados, []);
  assert.equal(r.pendencias.length, 1);
  assert.match(r.pendencias[0].motivo, /ligar o recibo às linhas/, "o erro original continua visível");
  assert.equal(recibosDe(c).length, 1, "com as linhas ainda presas, apagar o recibo violaria a FK: fica registrado, não escondido");
  assert.ok(erros.length >= 1, "a falha da compensação foi registrada");
  assert.ok(erros.some((l) => /compensa|desfaz/i.test(l)), erros.join(" | "));
  assert.ok(erros.every((l) => l.includes("[receita-saude/emissao]") && !l.includes(MENSAGEM_DO_BANCO)), erros.join(" | "));
});

test("criarRecibosElegiveis: vínculo falha, as linhas são soltas mas apagar o recibo falha: registra e mantém o motivo original", async (t) => {
  const erros = capturarErros(t);
  const c = cenario({ linhas: [linha()] });
  const comVinculo = comFalhaNoVinculo(c.supabase);
  const supabase = comFalhaDeBanco(comVinculo, { tabela: "ReciboReceitaSaude", op: "delete" });

  const r = await criarRecibosElegiveis(supabase, OWNER, c.deps);

  assert.equal(r.pendencias.length, 1);
  assert.match(r.pendencias[0].motivo, /ligar o recibo às linhas/);
  assert.deepEqual(vinculos(c), [[1, null]], "as linhas foram soltas");
  assertLogDeBanco(erros);
});

test("criarRecibosElegiveis: compensação que funciona não registra erro nenhum", async (t) => {
  const erros = capturarErros(t);
  const c = cenario({ linhas: [linha()] });
  await criarRecibosElegiveis(comFalhaNoVinculo(c.supabase), OWNER, c.deps);
  assert.equal(recibosDe(c).length, 0);
  assert.deepEqual(erros, []);
});

// ------------------------------------------------------------------ enviarRecibo reconfere o pagamento (R26)

// O recibo em fila (ou em erro reenviável, parado por dias) guarda o valor e a data de quando foi
// criado; o pagamento pode ter sido corrigido ou apagado nesse intervalo. Depois de reivindicar
// (quando os gatilhos do banco já travam o pagamento) e antes de chamar a Rebots, o envio relê as
// linhas do recibo e compara a soma de valor_aplicado (em centavos) e a data do recebimento.
const MENSAGEM_PAGAMENTO_MUDOU = "O pagamento mudou depois de o recibo ser criado; use Emitir de novo";

// Recibo 1 (R$ 150,50, 10/12/2026) com duas linhas de R$ 100,00 e R$ 50,50.
function cenarioDoPagamento({ valorA = 100, valorB = 50.5, reciboValor = "150.50", reciboExtra = {} } = {}) {
  return cenario({
    recibos: [recibo({ id: 1, valor: reciboValor, ...reciboExtra })],
    linhas: [
      linha({ pagamentoId: 1, reciboId: 1, valor: valorA, dataAtendimento: "2026-12-05" }),
      linha({ pagamentoId: 2, reciboId: 1, valor: valorB, dataAtendimento: "2026-12-12" }),
    ],
  });
}

function assertErroDefinitivoPorPagamentoMudado(c, cliente) {
  assert.equal(cliente.chamadas.emitir.length, 0, "a Rebots nunca é chamada com o valor velho");
  const r = recibosDe(c)[0];
  assert.equal(r.status, "erro");
  assert.equal(r.erro_reenviavel, false, "definitivo: só Emitir de novo resolve");
  assert.equal(r.erro_mensagem, MENSAGEM_PAGAMENTO_MUDOU);
  assert.equal(r.erro_codigo, null);
  assert.equal(r.tentativas_envio, 1);
  assert.notEqual(r.updated_at, "2026-12-10T12:00:00.000Z", "toda escrita grava updated_at");
}

test("enviarRecibo (R26): pagamento igual ao snapshot (com soma em centavos, sem erro de ponto flutuante) envia normalmente", async () => {
  const c = cenarioDoPagamento();
  const cliente = clienteFalso();
  assert.equal(await enviarRecibo(c.supabase, cliente, 1), "enviado");
  assert.equal(cliente.chamadas.emitir.length, 1);
  assert.equal(recibosDe(c)[0].status, "processando");

  // 0,1 + 0,2 = 0,30000000000000004 em ponto flutuante; em centavos fecha com os R$ 0,30 do recibo.
  const deriva = cenarioDoPagamento({ valorA: 0.1, valorB: 0.2, reciboValor: "0.30" });
  const outro = clienteFalso();
  assert.equal(await enviarRecibo(deriva.supabase, outro, 1), "enviado");
  assert.equal(outro.chamadas.emitir.length, 1);
});

test("enviarRecibo (R26): valor do pagamento corrigido depois da criação vira erro definitivo, sem chamar a Rebots", async () => {
  const c = cenarioDoPagamento({ valorA: 90 });
  const cliente = clienteFalso();

  assert.equal(await enviarRecibo(c.supabase, cliente, 1), "erro");

  assertErroDefinitivoPorPagamentoMudado(c, cliente);
});

test("enviarRecibo (R26): data do recebimento corrigida depois da criação vira erro definitivo, sem chamar a Rebots", async () => {
  const c = cenarioDoPagamento();
  c.tabelas.Recebimento.find((r) => r.id === 10).data_recebimento = "2026-12-11";
  const cliente = clienteFalso();

  assert.equal(await enviarRecibo(c.supabase, cliente, 1), "erro");

  assertErroDefinitivoPorPagamentoMudado(c, cliente);
});

test("enviarRecibo (R26): linha de pagamento removida (uma das duas, ou todas) vira erro definitivo", async () => {
  const umaSo = cenarioDoPagamento();
  umaSo.tabelas.RecebimentoSessao.splice(1, 1);
  const clienteA = clienteFalso();
  assert.equal(await enviarRecibo(umaSo.supabase, clienteA, 1), "erro");
  assertErroDefinitivoPorPagamentoMudado(umaSo, clienteA);

  const nenhuma = cenario({ recibos: [recibo({ id: 1 })], linhasDosRecibosEmFila: false });
  const clienteB = clienteFalso();
  assert.equal(await enviarRecibo(nenhuma.supabase, clienteB, 1), "erro");
  assertErroDefinitivoPorPagamentoMudado(nenhuma, clienteB);
});

test("enviarRecibo (R26): recibo sem o recebimento no banco (apagado entre a leitura e a conferência) também não é enviado", async () => {
  const c = cenarioDoPagamento();
  c.tabelas.Recebimento.length = 0;
  const cliente = clienteFalso();
  assert.equal(await enviarRecibo(c.supabase, cliente, 1), "erro");
  assertErroDefinitivoPorPagamentoMudado(c, cliente);
});

test("enviarRecibo (R26): só contam as linhas DESTE recibo", async () => {
  const c = cenario({
    recibos: [recibo({ id: 1, valor: 100 }), recibo({ id: 2, valor: 80, recebimento: 11, paciente: 21 })],
    linhas: [
      linha({ pagamentoId: 1, reciboId: 1, valor: 100 }),
      linha({ pagamentoId: 2, reciboId: 2, valor: 80, recebimentoId: 11, pacienteId: 21 }),
    ],
  });
  const cliente = clienteFalso();
  assert.equal(await enviarRecibo(c.supabase, cliente, 1), "enviado");
  assert.equal(cliente.chamadas.emitir.length, 1);
  assert.equal(cliente.chamadas.emitir[0].receiptId, 1);
});

test("enviarRecibo (R26): o erro por pagamento mudado libera o lugar, e Emitir de novo cria o recibo com os valores atuais", async () => {
  const c = cenario({
    ambiente: "producao",
    recibos: [recibo({ id: 1, ambiente: "producao" })],
    linhas: [linha({ pagamentoId: 1, reciboId: 1, valor: 90 })],
    emissor: { emissor_ambiente: "producao" },
  });
  assert.equal(await enviarRecibo(c.supabase, clienteFalso(), 1), "erro");

  const r = await emitirDeNovo(c.supabase, 1, c.deps);

  assert.equal(typeof r.novoId, "number");
  const novo = recibosDe(c).find((x) => x.id === r.novoId);
  assert.equal(novo.status, "fila");
  assert.equal(novo.valor, 90);
  assert.deepEqual(vinculos(c), [[1, r.novoId]]);
});

test("reenviarCorrigido (R26): o recibo de erro reenviável parado por dias, com o pagamento mudado, não é reenviado com o valor velho", async () => {
  const c = cenario({
    recibos: [recibo({ id: 7, status: "erro", erro_reenviavel: true, erro_codigo: "31", erro_mensagem: "bloqueio" })],
    linhas: [linha({ pagamentoId: 1, reciboId: 7, valor: 120 })],
  });
  const cliente = clienteFalso();

  assert.deepEqual(await reenviarCorrigido(c.supabase, 7), { ok: true });
  assert.equal(recibosDe(c)[0].status, "fila");
  assert.equal(await enviarRecibo(c.supabase, cliente, 7), "erro");

  assert.equal(cliente.chamadas.emitir.length, 0);
  assert.equal(recibosDe(c)[0].status, "erro");
  assert.equal(recibosDe(c)[0].erro_reenviavel, false);
  assert.equal(recibosDe(c)[0].erro_mensagem, MENSAGEM_PAGAMENTO_MUDOU);
});

test("enviarRecibo (R26): erro de banco ao reler as linhas adia e devolve o recibo à fila, sem erro definitivo nem chamar a Rebots", async (t) => {
  for (const tabela of ["RecebimentoSessao", "Recebimento"]) {
    const erros = capturarErros(t);
    const c = cenarioDoPagamento();
    const supabase = comFalhaDeBanco(c.supabase, { tabela, op: "select" });
    const cliente = clienteFalso();

    assert.equal(await enviarRecibo(supabase, cliente, 1), "adiado", tabela);

    assert.equal(cliente.chamadas.emitir.length, 0, tabela);
    assert.equal(recibosDe(c)[0].status, "fila", `${tabela}: repetível`);
    assert.equal(recibosDe(c)[0].erro_mensagem, null, tabela);
    assert.equal(recibosDe(c)[0].erro_reenviavel, false, tabela);
    assertLogDeBanco(erros);
    t.mock.restoreAll();
  }
});

test("enviarRecibo (R26): se gravar o erro por pagamento mudado falhar no banco, o recibo volta à fila e adia (nada de erro definitivo por causa do banco)", async (t) => {
  const erros = capturarErros(t);
  const c = cenarioDoPagamento({ valorA: 90 });
  const supabase = comFalhaDeBanco(c.supabase, { tabela: "ReciboReceitaSaude", op: "update", quando: (q) => q.patch?.status === "erro" });
  const cliente = clienteFalso();

  assert.equal(await enviarRecibo(supabase, cliente, 1), "adiado");

  assert.equal(cliente.chamadas.emitir.length, 0);
  assert.equal(recibosDe(c)[0].status, "fila");
  assertLogDeBanco(erros);
});

test("enviarRecibo (R26): se o callback mudou o recibo no meio, o erro por pagamento mudado não o sobrescreve (pulado)", async () => {
  const c = cenarioDoPagamento({ valorA: 90 });
  // Simula outro processo que muda o recibo logo depois de a reivindicação valer: a gravação do
  // erro é condicional ao estado da tentativa e perde.
  const original = c.supabase.from.bind(c.supabase);
  let leituras = 0;
  const supabase = {
    ...c.supabase,
    from(nome) {
      const consulta = original(nome);
      if (nome !== "RecebimentoSessao" || consulta.op !== "select") return consulta;
      const executar = consulta.executar.bind(consulta);
      consulta.executar = () => {
        leituras += 1;
        recibosDe(c)[0].status = "emitido";
        return executar();
      };
      return consulta;
    },
  };
  const cliente = clienteFalso();

  assert.equal(await enviarRecibo(supabase, cliente, 1), "pulado");

  assert.ok(leituras >= 1);
  assert.equal(recibosDe(c)[0].status, "emitido", "o resultado que já estava gravado fica");
  assert.equal(recibosDe(c)[0].erro_mensagem, null);
  assert.equal(cliente.chamadas.emitir.length, 0);
});
