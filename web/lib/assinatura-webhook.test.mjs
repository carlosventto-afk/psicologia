import test from "node:test";
import assert from "node:assert/strict";
import {
  chavesDeBusca,
  atualizacaoPorEvento,
  localizarUsuario,
  casaPorCustomer,
  filtrosDaAtualizacao,
  processarEventoAssinatura,
} from "./assinatura-webhook.js";

const agora = new Date("2030-01-15T12:00:00.000Z");
const usuarioBase = {
  plano_pago: null,
  plano_pretendido: null,
  plano_pretendido_a_partir_de: null,
  asaas_subscription_id: null,
};

test("chavesDeBusca extrai as tres chaves", () => {
  const r = chavesDeBusca({
    payment: { subscription: "sub_fake1", customer: "cus_fake1" },
    checkout: { id: "chk_fake1" },
  });
  assert.deepEqual(r, { subscription: "sub_fake1", customer: "cus_fake1", checkout: "chk_fake1" });
});

test("chavesDeBusca devolve null nas ausentes", () => {
  assert.deepEqual(chavesDeBusca({ event: "X" }), { subscription: null, customer: null, checkout: null });
  assert.deepEqual(chavesDeBusca({ subscription: { id: "sub_fake2" } }), {
    subscription: "sub_fake2",
    customer: null,
    checkout: null,
  });
});

test("pagamento confirmado libera plano pretendido sem data", () => {
  const evento = {
    event: "PAYMENT_CONFIRMED",
    payment: { subscription: "sub_fake1", billingType: "CREDIT_CARD" },
  };
  const r = atualizacaoPorEvento(evento, { ...usuarioBase, plano_pretendido: "gestao" }, agora);
  assert.equal(r.plano, "gestao");
  assert.equal(r.plano_pago, "gestao");
  assert.equal(r.plano_pretendido, null);
  assert.equal(r.plano_pretendido_a_partir_de, null);
  assert.equal(r.assinatura_status, "ativa");
  assert.equal(r.assinatura_vencida_em, null);
  assert.equal(r.teste_plano, null);
  assert.equal(r.teste_expira_em, null);
  assert.equal(r.teste_aviso_enviado_em, null);
  assert.equal(r.asaas_subscription_id, "sub_fake1");
  assert.equal(r.asaas_checkout_id, null);
  assert.equal(r.assinatura_forma_pagamento, "CREDIT_CARD");
});

test("pendencia com data futura nao e liberada", () => {
  const evento = { event: "PAYMENT_RECEIVED", payment: { subscription: "sub_fake1" } };
  const r = atualizacaoPorEvento(
    evento,
    { ...usuarioBase, plano_pago: "basico", plano_pretendido: "gestao", plano_pretendido_a_partir_de: "2031-01-01T00:00:00Z" },
    agora,
  );
  assert.equal(r.plano, "basico");
  assert.equal(r.plano_pago, undefined);
});

test("confirmacao sem pendencia sincroniza so o plano", () => {
  const evento = { event: "PAYMENT_CONFIRMED", payment: { subscription: "sub_fake1" } };
  const r = atualizacaoPorEvento(evento, { ...usuarioBase, plano_pago: "basico", asaas_subscription_id: "sub_fake1" }, agora);
  assert.equal(r.plano, "basico");
  assert.equal(r.plano_pago, undefined);
  assert.equal(r.asaas_subscription_id, undefined);
  assert.equal(r.assinatura_status, "ativa");
});

test("PAYMENT_OVERDUE marca inadimplente", () => {
  const r = atualizacaoPorEvento({ event: "PAYMENT_OVERDUE", payment: {} }, usuarioBase, agora);
  assert.deepEqual(r, { assinatura_status: "inadimplente", assinatura_vencida_em: agora.toISOString() });
});

test("CHECKOUT_EXPIRED limpa pendencia se nao ha assinatura", () => {
  const r = atualizacaoPorEvento({ event: "CHECKOUT_EXPIRED", checkout: { id: "chk_fake1" } }, usuarioBase, agora);
  assert.deepEqual(r, { asaas_checkout_id: null, asaas_checkout_plano: null });
  const c = atualizacaoPorEvento({ event: "CHECKOUT_CANCELED", checkout: { id: "chk_fake1" } }, usuarioBase, agora);
  assert.deepEqual(c, r);
});

test("CHECKOUT_EXPIRED com assinatura existente devolve null", () => {
  const u = { ...usuarioBase, asaas_subscription_id: "sub_fake1", plano_pretendido: "gestao" };
  assert.equal(atualizacaoPorEvento({ event: "CHECKOUT_EXPIRED", checkout: { id: "c" } }, u, agora), null);
  assert.equal(atualizacaoPorEvento({ event: "CHECKOUT_CANCELED", checkout: { id: "c" } }, u, agora), null);
});

test("CHECKOUT_PAID e SUBSCRIPTION_CREATED gravam assinatura quando ausente", () => {
  const pago = atualizacaoPorEvento(
    { event: "CHECKOUT_PAID", checkout: { id: "chk_fake1", subscription: "sub_fake3" } },
    usuarioBase,
    agora,
  );
  assert.deepEqual(pago, { asaas_subscription_id: "sub_fake3" });
  const criada = atualizacaoPorEvento(
    { event: "SUBSCRIPTION_CREATED", subscription: { id: "sub_fake4" } },
    { ...usuarioBase, asaas_checkout_id: "chk_fake1" },
    agora,
  );
  assert.deepEqual(criada, { asaas_subscription_id: "sub_fake4" });
});

test("SUBSCRIPTION_CREATED sem id ou com assinatura ja gravada devolve null", () => {
  assert.equal(atualizacaoPorEvento({ event: "SUBSCRIPTION_CREATED", subscription: {} }, usuarioBase, agora), null);
  assert.equal(
    atualizacaoPorEvento(
      { event: "SUBSCRIPTION_CREATED", subscription: { id: "sub_fake4" } },
      { ...usuarioBase, asaas_checkout_id: "chk_fake1", asaas_subscription_id: "sub_fake1" },
      agora,
    ),
    null,
  );
});

test("evento desconhecido devolve null", () => {
  assert.equal(atualizacaoPorEvento({ event: "OUTRO" }, usuarioBase, agora), null);
});

test("forma de pagamento fora da lista nao e gravada", () => {
  const r = atualizacaoPorEvento(
    { event: "PAYMENT_CONFIRMED", payment: { subscription: "sub_fake1", billingType: "DEBIT_CARD" } },
    usuarioBase,
    agora,
  );
  assert.equal("assinatura_forma_pagamento" in r, false);
  const ok = atualizacaoPorEvento(
    { event: "PAYMENT_CONFIRMED", payment: { subscription: "sub_fake1", billingType: "PIX" } },
    usuarioBase,
    agora,
  );
  assert.equal(ok.assinatura_forma_pagamento, "PIX");
});

test("CHECKOUT_PAID resolve a assinatura por payment.subscription", () => {
  const r = atualizacaoPorEvento(
    { event: "CHECKOUT_PAID", payment: { subscription: "sub_fake5" } },
    usuarioBase,
    agora,
  );
  assert.deepEqual(r, { asaas_subscription_id: "sub_fake5" });
});

const PRECOS = { gestao: 49.9, marketing: 39.9 };
const eventoCartao = (extra = {}) => ({
  event: "PAYMENT_CONFIRMED",
  payment: { subscription: "sub_fake9", customer: "cus_fake1", billingType: "CREDIT_CARD", value: 49.9, ...extra },
});

// Admin falso: registra as consultas e responde conforme a coluna do eq().
function adminFalso(linhas) {
  const consultas = [];
  return {
    consultas,
    from() {
      const q = { filtros: [] };
      const b = {
        select: () => b,
        eq: (col, val) => (q.filtros.push(["eq", col, val]), b),
        is: (col, val) => (q.filtros.push(["is", col, val]), b),
        not: (col, op, val) => (q.filtros.push(["not", col, op, val]), b),
        maybeSingle: async () => {
          consultas.push(q.filtros);
          const col = q.filtros[0][1];
          return { data: linhas[col]?.[q.filtros[0][2]] ?? null, error: null };
        },
      };
      return b;
    },
  };
}

test("localizarUsuario tenta assinatura, depois checkout, depois customer", async () => {
  const admin = adminFalso({ asaas_customer_id: { cus_fake1: { id: "u1", asaas_checkout_plano: "gestao" } } });
  const u = await localizarUsuario(
    admin,
    { subscription: "sub_fake1", checkout: "chk_fake1", customer: "cus_fake1" },
    { evento: eventoCartao(), precos: PRECOS },
  );
  assert.equal(u.id, "u1");
  assert.deepEqual(
    admin.consultas.map((f) => f[0][1]),
    ["asaas_subscription_id", "asaas_checkout_id", "asaas_customer_id"],
  );
});

test("localizarUsuario por customer exige sem assinatura e com checkout", async () => {
  const admin = adminFalso({ asaas_customer_id: { cus_fake1: { id: "u1" } } });
  await localizarUsuario(admin, { subscription: null, checkout: null, customer: "cus_fake1" }, { evento: eventoCartao(), precos: PRECOS });
  assert.deepEqual(admin.consultas[0].slice(1), [
    ["is", "asaas_subscription_id", null],
    ["not", "asaas_checkout_id", "is", null],
  ]);
});

test("localizarUsuario para na primeira chave que casa", async () => {
  const admin = adminFalso({ asaas_subscription_id: { sub_fake1: { id: "u2" } } });
  const u = await localizarUsuario(admin, { subscription: "sub_fake1", checkout: "chk_fake1", customer: "cus_fake1" });
  assert.equal(u.id, "u2");
  assert.equal(admin.consultas.length, 1);
});

test("localizarUsuario devolve null quando nada casa ou sem chaves", async () => {
  const admin = adminFalso({});
  assert.equal(await localizarUsuario(admin, { subscription: "a", checkout: "b", customer: "c" }), null);
  assert.equal(admin.consultas.length, 3);
  const vazio = adminFalso({});
  assert.equal(await localizarUsuario(vazio, { subscription: null, checkout: null, customer: null }), null);
  assert.equal(vazio.consultas.length, 0);
});

test("localizarUsuario por customer exige cartao, subscription e valor do plano do checkout", async () => {
  const linhas = { asaas_customer_id: { cus_fake1: { id: "u1", asaas_checkout_plano: "gestao" } } };
  const chaves = { subscription: null, checkout: null, customer: "cus_fake1" };
  const ok = await localizarUsuario(adminFalso(linhas), chaves, { evento: eventoCartao(), precos: PRECOS });
  assert.equal(ok.id, "u1");
  for (const extra of [{ billingType: "BOLETO" }, { subscription: null }, { value: 79.9 }]) {
    const r = await localizarUsuario(adminFalso(linhas), chaves, { evento: eventoCartao(extra), precos: PRECOS });
    assert.equal(r, null, JSON.stringify(extra));
  }
  assert.equal(casaPorCustomer(eventoCartao(), { asaas_checkout_plano: null }, PRECOS), false);
  const u = { asaas_checkout_plano: "gestao" };
  const sub = (extra) => ({ event: "SUBSCRIPTION_CREATED", subscription: { id: "s", billingType: "CREDIT_CARD", value: 49.9, ...extra } });
  assert.equal(casaPorCustomer(sub(), u, PRECOS), true);
  assert.equal(casaPorCustomer(sub({ id: undefined }), u, PRECOS), false);
  assert.equal(casaPorCustomer(sub({ billingType: "BOLETO" }), u, PRECOS), false);
  assert.equal(casaPorCustomer(sub({ billingType: undefined }), u, PRECOS), false);
  assert.equal(casaPorCustomer(sub({ value: 79.9 }), u, PRECOS), false);
  assert.equal(casaPorCustomer(sub(), {}, PRECOS), false);
});

test("localizarUsuario propaga erro do banco", async () => {
  const admin = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: new Error("boom") }) }) }) }) };
  await assert.rejects(localizarUsuario(admin, { subscription: "s", checkout: null, customer: null }), /boom/);
});

test("chavesDeBusca expoe customer de SUBSCRIPTION_CREATED", () => {
  const r = chavesDeBusca({ event: "SUBSCRIPTION_CREATED", subscription: { id: "sub_fake1", customer: "cus_fake1" } });
  assert.deepEqual(r, { subscription: "sub_fake1", customer: "cus_fake1", checkout: null });
});

test("SUBSCRIPTION_CREATED sem checkout aberto nao grava assinatura", () => {
  assert.equal(
    atualizacaoPorEvento({ event: "SUBSCRIPTION_CREATED", subscription: { id: "sub_fake4" } }, usuarioBase, agora),
    null,
  );
});

test("primeira cobranca do cartao ativa o plano do checkout e preserva nada pendente", () => {
  const u = {
    ...usuarioBase,
    asaas_checkout_id: "chk_fake1",
    asaas_checkout_plano: "gestao_marketing",
    plano_pretendido: "gratis",
    plano_pretendido_a_partir_de: "2031-01-01T00:00:00Z",
  };
  const r = atualizacaoPorEvento(eventoCartao(), u, agora);
  assert.equal(r.plano, "gestao_marketing");
  assert.equal(r.plano_pago, "gestao_marketing");
  assert.equal(r.plano_pretendido, null);
  assert.equal(r.plano_pretendido_a_partir_de, null);
  assert.equal(r.asaas_checkout_id, null);
  assert.equal(r.asaas_checkout_plano, null);
  assert.equal(r.asaas_subscription_id, "sub_fake9");
});

test("CHECKOUT_EXPIRED nao mexe em plano_pretendido e filtra pelo checkout do evento", () => {
  const u = { ...usuarioBase, plano_pretendido: "gratis", asaas_checkout_id: "chk_fake1" };
  const r = atualizacaoPorEvento({ event: "CHECKOUT_EXPIRED", checkout: { id: "chk_fake1" } }, u, agora);
  assert.equal("plano_pretendido" in r, false);
  assert.deepEqual(filtrosDaAtualizacao({ event: "CHECKOUT_EXPIRED", checkout: { id: "chk_fake1" } }), {
    asaas_checkout_id: "chk_fake1",
  });
  assert.deepEqual(filtrosDaAtualizacao({ event: "PAYMENT_CONFIRMED" }), {});
});

test("PAYMENT_RECEIVED de cartao e ignorado; de boleto/Pix continua", () => {
  const u = { ...usuarioBase, plano_pago: "gestao", asaas_subscription_id: "sub_fake1" };
  assert.equal(atualizacaoPorEvento({ ...eventoCartao(), event: "PAYMENT_RECEIVED" }, u, agora), null);
  for (const billingType of ["BOLETO", "PIX"]) {
    const r = atualizacaoPorEvento(
      { event: "PAYMENT_RECEIVED", payment: { subscription: "sub_fake1", billingType } },
      u,
      agora,
    );
    assert.equal(r.assinatura_status, "ativa");
  }
  assert.equal(
    atualizacaoPorEvento({ ...eventoCartao(), event: "PAYMENT_CONFIRMED" }, u, agora).assinatura_status,
    "ativa",
  );
});

// Admin falso completo para processarEventoAssinatura.
function adminCompleto({ usuarios = {}, eventos = {}, erroLookup = null, erroUpdate = null } = {}) {
  const estado = { eventos, atualizacoesUsuarios: [], inserts: 0 };
  return {
    estado,
    from(tabela) {
      if (tabela === "Usuarios") {
        return {
          select: () => {
            const b = {
              eq: (col, val) => ((b.val = val), (b.col = col), b),
              is: () => b,
              not: () => b,
              maybeSingle: async () =>
                erroLookup ? { data: null, error: erroLookup } : { data: usuarios[b.col]?.[b.val] ?? null, error: null },
            };
            return b;
          },
          update: (valores) => {
            const filtros = [];
            const b = {
              eq: (c, v) => (filtros.push([c, v]), b),
              then: (res) => {
                if (!erroUpdate) estado.atualizacoesUsuarios.push({ valores, filtros });
                return Promise.resolve({ error: erroUpdate }).then(res);
              },
            };
            return b;
          },
        };
      }
      return {
        insert: async (linha) => {
          if (estado.eventos[linha.asaas_event_id]) return { error: { code: "23505" } };
          estado.inserts += 1;
          estado.eventos[linha.asaas_event_id] = { processado_com_sucesso: linha.processado_com_sucesso };
          return { error: null };
        },
        select: () => ({
          eq: (_c, id) => ({ maybeSingle: async () => ({ data: estado.eventos[id] ?? null, error: null }) }),
        }),
        update: (valores) => ({
          eq: async (_c, id) => {
            Object.assign(estado.eventos[id], valores);
            return { error: null };
          },
        }),
      };
    },
  };
}

const eventoPagamento = { id: "evt_fake1", event: "PAYMENT_CONFIRMED", payment: { subscription: "sub_fake1", billingType: "PIX" } };
const usuarioSub = { id: "u1", asaas_subscription_id: "sub_fake1", plano_pago: "gestao" };

test("erro ao localizar usuario responde 500 e nao grava o evento", async () => {
  const admin = adminCompleto({ erroLookup: new Error("db fora") });
  const r = await processarEventoAssinatura(admin, eventoPagamento, { precos: PRECOS, agora });
  assert.equal(r.status, 500);
  assert.equal(admin.estado.inserts, 0);
});

test("falha no update deixa o evento false e a retentativa reprocessa", async () => {
  const usuarios = { asaas_subscription_id: { sub_fake1: usuarioSub } };
  const admin = adminCompleto({ usuarios, erroUpdate: { message: "falhou" } });
  const r1 = await processarEventoAssinatura(admin, eventoPagamento, { precos: PRECOS, agora });
  assert.equal(r1.status, 500);
  assert.equal(admin.estado.eventos.evt_fake1.processado_com_sucesso, false);
  assert.equal(admin.estado.eventos.evt_fake1.mensagem_erro, "falhou");

  const admin2 = adminCompleto({ usuarios, eventos: admin.estado.eventos });
  const r2 = await processarEventoAssinatura(admin2, eventoPagamento, { precos: PRECOS, agora });
  assert.equal(r2.status, 200);
  assert.equal(r2.aplicou, true);
  assert.equal(admin2.estado.atualizacoesUsuarios.length, 1);
  assert.equal(admin2.estado.eventos.evt_fake1.processado_com_sucesso, true);
});

test("duplicado ja processado responde 200 sem reprocessar", async () => {
  const usuarios = { asaas_subscription_id: { sub_fake1: usuarioSub } };
  const admin = adminCompleto({ usuarios, eventos: { evt_fake1: { processado_com_sucesso: true } } });
  const r = await processarEventoAssinatura(admin, eventoPagamento, { precos: PRECOS, agora });
  assert.equal(r.status, 200);
  assert.match(r.mensagem, /duplicado/);
  assert.equal(admin.estado.atualizacoesUsuarios.length, 0);
});

test("CHECKOUT_EXPIRED aplica o filtro do checkout no update", async () => {
  const usuarios = { asaas_checkout_id: { chk_fake1: { id: "u1", asaas_subscription_id: null } } };
  const admin = adminCompleto({ usuarios });
  const r = await processarEventoAssinatura(
    admin,
    { id: "evt_fake2", event: "CHECKOUT_EXPIRED", checkout: { id: "chk_fake1" } },
    { precos: PRECOS, agora },
  );
  assert.equal(r.status, 200);
  assert.deepEqual(admin.estado.atualizacoesUsuarios[0].filtros, [
    ["id", "u1"],
    ["asaas_checkout_id", "chk_fake1"],
  ]);
});

// Admin falso com um unico usuario mutavel: o UPDATE altera o objeto, as buscas leem dele.
function adminSequencia(usuario) {
  const eventos = {};
  return {
    eventos,
    from(tabela) {
      if (tabela === "Usuarios") {
        return {
          select: () => {
            const filtros = [];
            const b = {
              eq: (c, v) => (filtros.push((u) => u[c] === v), b),
              is: (c) => (filtros.push((u) => u[c] == null), b),
              not: (c) => (filtros.push((u) => u[c] != null), b),
              maybeSingle: async () => ({ data: filtros.every((f) => f(usuario)) ? { ...usuario } : null, error: null }),
            };
            return b;
          },
          update: (valores) => {
            const filtros = [];
            const b = {
              eq: (c, v) => (filtros.push((u) => u[c] === v), b),
              then: (res) => {
                if (filtros.every((f) => f(usuario))) Object.assign(usuario, valores);
                return Promise.resolve({ error: null }).then(res);
              },
            };
            return b;
          },
        };
      }
      return {
        insert: async (l) => ((eventos[l.asaas_event_id] = { processado_com_sucesso: l.processado_com_sucesso }), { error: null }),
        update: (v) => ({ eq: async (_c, id) => (Object.assign(eventos[id], v), { error: null }) }),
      };
    },
  };
}

for (const [nome, eventoAssinatura] of [
  [
    "SUBSCRIPTION_CREATED",
    { id: "evt_a", event: "SUBSCRIPTION_CREATED", subscription: { id: "sub_fake9", customer: "cus_fake1", billingType: "CREDIT_CARD", value: 49.9 } },
  ],
  ["CHECKOUT_PAID", { id: "evt_a", event: "CHECKOUT_PAID", checkout: { id: "chk_fake1", subscription: "sub_fake9" } }],
]) {
  test(`${nome} e depois PAYMENT_CONFIRMED ativam o plano do checkout`, async () => {
    const usuario = {
      id: "u1",
      nome: "Fulana Ficticia",
      asaas_customer_id: "cus_fake1",
      asaas_checkout_id: "chk_fake1",
      asaas_checkout_plano: "gestao",
      asaas_subscription_id: null,
      plano: "gratis",
      plano_pago: null,
      plano_pretendido: null,
      plano_pretendido_a_partir_de: null,
    };
    const admin = adminSequencia(usuario);
    const r1 = await processarEventoAssinatura(admin, eventoAssinatura, { precos: PRECOS, agora });
    assert.equal(r1.aplicou, true);
    assert.equal(usuario.asaas_subscription_id, "sub_fake9");
    assert.equal(usuario.asaas_checkout_plano, "gestao");

    const r2 = await processarEventoAssinatura(admin, { id: "evt_b", ...eventoCartao() }, { precos: PRECOS, agora });
    assert.equal(r2.status, 200);
    assert.equal(usuario.plano, "gestao");
    assert.equal(usuario.plano_pago, "gestao");
    assert.equal(usuario.assinatura_status, "ativa");
    assert.equal(usuario.asaas_checkout_plano, null);
    assert.equal(usuario.asaas_checkout_id, null);
    // O e-mail ao admin sai quando a atualizacao traz plano_pago.
    assert.equal(Boolean(r2.atualizacao.plano_pago), true);
  });
}

test("pagamento de boleto nao consome o plano do checkout", () => {
  const u = { ...usuarioBase, asaas_checkout_id: "chk_fake1", asaas_checkout_plano: "gestao", asaas_subscription_id: "sub_fake1" };
  const r = atualizacaoPorEvento(
    { event: "PAYMENT_CONFIRMED", payment: { subscription: "sub_fake1", billingType: "BOLETO" } },
    u,
    agora,
  );
  assert.equal(r.plano_pago, undefined);
});

test("falha ao registrar o desfecho do evento responde 500", async () => {
  const base = adminSequencia({ id: "u1", asaas_subscription_id: "sub_fake1", plano_pago: "gestao" });
  const admin = {
    from(t) {
      const q = base.from(t);
      if (t === "EventoAssinatura") return { ...q, update: () => ({ eq: async () => ({ error: { message: "x" } }) }) };
      return q;
    },
  };
  const r = await processarEventoAssinatura(admin, eventoPagamento, { precos: PRECOS, agora });
  assert.equal(r.status, 500);
});
