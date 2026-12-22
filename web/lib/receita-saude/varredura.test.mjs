import test from "node:test";
import assert from "node:assert/strict";
import {
  LIMITE_POR_CATEGORIA,
  deveTentarEntrega,
  deveAlertarErro,
  deveAlertarProcessandoParado,
  deveAlertarEntregaEsgotada,
  entregaEsgotada,
  decidirPosEntrega,
  montarEmailAlertaRecibo,
  montarEmailAlertaAdmin,
  executarVarredura,
} from "./varredura.js";
import {
  OWNER,
  OUTRO_OWNER,
  ADMIN_ID,
  HOJE,
  AGORA,
  linha,
  reciboBase,
  reciboEmitido,
  emissorBase,
  clienteFalso,
  logMudo,
  horasAntes,
  criarCenario,
  criarEnvios,
  criarAlertas,
  acessoLiberado,
} from "./_cenario.mjs";

const FALHA_ENTREGA = "Falha na entrega (e-mail: smtp caiu)";
const ERRO_DE_CANCELAMENTO = "Não foi possível cancelar o recibo. O prazo de cancelamento terminou.";

const recibosDe = (c) => c.tabelas.ReciboReceitaSaude;
const reciboDe = (c, id) => recibosDe(c).find((r) => r.id === id);

// deps da varredura com tudo falso e injetável.
function preparar(c, { cliente = clienteFalso(), envios = criarEnvios(), alertas = criarAlertas(), extra = {} } = {}) {
  const deps = {
    cliente,
    listarLinhas: c.listarLinhasDe,
    enviarAlerta: alertas.enviarAlerta,
    agora: AGORA,
    ambiente: "sandbox",
    log: logMudo,
    acessoPermitido: acessoLiberado,
    entrega: { enviarEmail: envios.enviarEmail, enviarDocumento: envios.enviarDocumento, log: logMudo },
    ...extra,
  };
  return { deps, cliente, envios: envios.envios, alertas, correr: () => executarVarredura(c.supabase, deps) };
}

// ------------------------------------------------------------------ regras puras

test("deveAlertarErro: verdadeiro para erro sem alertada_em; falso com alertada_em ou outro status", () => {
  assert.equal(deveAlertarErro({ status: "erro", alertada_em: null }), true);
  assert.equal(deveAlertarErro({ status: "erro" }), true);
  assert.equal(deveAlertarErro({ status: "erro", alertada_em: "2026-12-21T10:00:00.000Z" }), false);
  assert.equal(deveAlertarErro({ status: "fila", alertada_em: null }), false);
  assert.equal(deveAlertarErro(null), false);
});

test("deveAlertarProcessandoParado: falso com 25 h, verdadeiro com 27 h, falso se já alertado", () => {
  const processando = (extra) => ({ status: "processando", alertada_em: null, updated_at: horasAntes(27), ...extra });
  assert.equal(deveAlertarProcessandoParado(processando({ updated_at: horasAntes(25) }), AGORA), false);
  assert.equal(deveAlertarProcessandoParado(processando(), AGORA), true);
  assert.equal(deveAlertarProcessandoParado(processando({ alertada_em: horasAntes(1) }), AGORA), false);
  assert.equal(deveAlertarProcessandoParado(processando({ status: "emitido" }), AGORA), false);
  assert.equal(deveAlertarProcessandoParado(processando({ updated_at: null }), AGORA), false);
  assert.equal(deveAlertarProcessandoParado(processando({ updated_at: "lixo" }), AGORA), false);
});

test("deveAlertarEntregaEsgotada: só emitido de produção, no limite, com falha de entrega e sem alerta anterior", () => {
  const esgotado = (extra) => ({
    status: "emitido",
    ambiente: "producao",
    tentativas_entrega: 3,
    ultimo_erro: FALHA_ENTREGA,
    alertada_em: null,
    ...extra,
  });
  assert.equal(deveAlertarEntregaEsgotada(esgotado()), true);
  assert.equal(deveAlertarEntregaEsgotada(esgotado({ alertada_em: horasAntes(1) })), false);
  assert.equal(deveAlertarEntregaEsgotada(esgotado({ tentativas_entrega: 2 })), false);
  assert.equal(deveAlertarEntregaEsgotada(esgotado({ ambiente: "sandbox" })), false);
  assert.equal(deveAlertarEntregaEsgotada(esgotado({ status: "cancelando" })), false);
  // Silêncio: esgotou sem falha (nada a enviar) ou o erro é de cancelamento (R17).
  assert.equal(deveAlertarEntregaEsgotada(esgotado({ ultimo_erro: null })), false);
  assert.equal(deveAlertarEntregaEsgotada(esgotado({ ultimo_erro: ERRO_DE_CANCELAMENTO })), false);
});

test("deveTentarEntrega: precisa de canal realmente pendente, com o dado do pagador (ou cópia pendente)", () => {
  const emitido = (extra) => ({
    status: "emitido",
    ambiente: "producao",
    tentativas_entrega: 0,
    pagador_email: "pagador@example.com",
    pagador_telefone: "11999990000",
    enviada_email_em: null,
    enviada_whatsapp_em: null,
    copia_profissional_em: null,
    ...extra,
  });
  assert.equal(deveTentarEntrega(emitido()), true);
  assert.equal(deveTentarEntrega(emitido({ tentativas_entrega: 3 })), false);
  assert.equal(deveTentarEntrega(emitido({ ambiente: "sandbox" })), false);
  assert.equal(deveTentarEntrega(emitido({ status: "erro" })), false);

  const semDados = { pagador_email: null, pagador_telefone: null };
  const tudoEnviado = { enviada_email_em: "x", enviada_whatsapp_em: "x", copia_profissional_em: "x" };
  assert.equal(deveTentarEntrega(emitido({ ...semDados, copia_profissional_em: "x" })), false, "nada a enviar");
  assert.equal(deveTentarEntrega(emitido({ ...semDados })), true, "só a cópia pendente");
  assert.equal(deveTentarEntrega(emitido({ ...tudoEnviado })), false);
  assert.equal(deveTentarEntrega(emitido({ ...tudoEnviado, enviada_email_em: null })), true, "e-mail pendente");
  assert.equal(deveTentarEntrega(emitido({ ...tudoEnviado, enviada_whatsapp_em: null })), true, "WhatsApp pendente");
  assert.equal(deveTentarEntrega(emitido({ ...tudoEnviado, enviada_whatsapp_em: null, pagador_telefone: null })), false);
});

test("decidirPosEntrega: tentou conta 1 tentativa; tudo pulado encerra em silêncio; esgota ao chegar ao limite com falha", () => {
  const estados = (email, whatsapp, copia) => ({ email, whatsapp, copia });

  assert.deepEqual(decidirPosEntrega(0, estados("enviado", "pulado", "enviado")), {
    tentou: true,
    novaContagem: 1,
    encerradaEmSilencio: false,
    esgotada: false,
    adiada: false,
  });
  assert.deepEqual(decidirPosEntrega(0, estados("pulado", "pulado", "pulado")), {
    tentou: false,
    novaContagem: 3,
    encerradaEmSilencio: true,
    esgotada: false,
    adiada: false,
  });
  assert.equal(decidirPosEntrega(1, estados("falhou", "pulado", "pulado")).esgotada, false);
  assert.equal(decidirPosEntrega(2, estados("falhou", "pulado", "pulado")).esgotada, true);
  assert.equal(decidirPosEntrega(2, estados("pulado", "pulado", "falhou")).esgotada, true, "a cópia também conta");
  assert.equal(decidirPosEntrega(2, estados("enviado", "enviado", "enviado")).esgotada, false, "na última tentativa deu certo");
  assert.equal(decidirPosEntrega(null, estados("falhou", "pulado", "pulado")).novaContagem, 1);

  assert.equal(entregaEsgotada(3, estados("pulado", "falhou", "pulado")), true);
  assert.equal(entregaEsgotada(2, estados("falhou", "falhou", "falhou")), false);
});

test("decidirPosEntrega: 'adiado' (a entrega não conseguiu ler o recibo) não encerra, não conta tentativa e não esgota", () => {
  const adiados = { email: "adiado", whatsapp: "adiado", copia: "adiado" };
  for (const contagem of [0, 1, 2, null, undefined]) {
    assert.deepEqual(decidirPosEntrega(contagem, adiados), {
      tentou: false,
      novaContagem: contagem ?? 0,
      encerradaEmSilencio: false,
      esgotada: false,
      adiada: true,
    });
  }
  // Sem 'adiado' nada muda; com algum canal tentado, a tentativa vale como sempre.
  assert.equal(decidirPosEntrega(2, { email: "falhou", whatsapp: "adiado", copia: "pulado" }).esgotada, true);
  assert.equal(decidirPosEntrega(2, { email: "falhou", whatsapp: "adiado", copia: "pulado" }).adiada, false);
});

test("montarEmailAlertaRecibo: cada tipo tem assunto próprio, escapa o HTML e traz o que o profissional precisa", () => {
  const recibo = {
    pagador_nome: "<b>Maria</b>",
    valor: 150,
    data_pagamento: "2026-12-10",
    erro_mensagem: "Corrija o CPF do pagador no cadastro.",
    erro_reenviavel: false,
    ultimo_erro: FALHA_ENTREGA,
    tentativas_entrega: 3,
  };
  const erro = montarEmailAlertaRecibo({ tipo: "erro", recibo, nomeProfissional: "Ana <i>Silva</i>" });
  const parado = montarEmailAlertaRecibo({ tipo: "parado", recibo, nomeProfissional: "Ana" });
  const entrega = montarEmailAlertaRecibo({ tipo: "entrega", recibo, nomeProfissional: "Ana" });

  assert.equal(new Set([erro.subject, parado.subject, entrega.subject]).size, 3);
  for (const { subject, html } of [erro, parado, entrega]) {
    assert.ok(subject.length > 0);
    assert.ok(html.includes("&lt;b&gt;Maria&lt;/b&gt;"), "nome do pagador escapado");
    assert.ok(!html.includes("<b>Maria"), "nada de HTML solto");
    assert.ok(html.includes("R$ 150,00"));
    assert.ok(html.includes("10/12/2026"));
  }
  assert.ok(erro.html.includes("Ana &lt;i&gt;Silva&lt;/i&gt;"));
  assert.ok(erro.html.includes("Corrija o CPF do pagador no cadastro."));
  assert.ok(parado.html.includes("26"));
  assert.ok(entrega.html.includes("smtp caiu"));
  assert.ok(entrega.html.includes("3 tentativas"));

  // Sem nome do profissional, ainda cumprimenta.
  assert.ok(montarEmailAlertaRecibo({ tipo: "erro", recibo, nomeProfissional: "" }).html.includes("Olá!"));
  assert.throws(() => montarEmailAlertaRecibo({ tipo: "inexistente", recibo }), /desconhecido/);
});

test("montarEmailAlertaAdmin: lista os recibos e profissionais afetados e escapa o HTML", () => {
  const { subject, html } = montarEmailAlertaAdmin({
    codigo: "30",
    mensagem: "O certificado <b>expirou</b>.",
    itens: [
      { reciboId: 41, nomeProfissional: "Ana" },
      { reciboId: 42, nomeProfissional: "" },
    ],
  });
  assert.ok(subject.includes("30"));
  assert.ok(html.includes("Recibo 41 (Ana)"));
  assert.ok(html.includes("Recibo 42"));
  assert.ok(html.includes("&lt;b&gt;expirou&lt;/b&gt;"));
});

// ------------------------------------------------------------------ passos 1 e 2: criação e envio

test("executarVarredura: emissor em modo exportação não cria nem envia nada", async () => {
  const c = criarCenario({
    linhas: [linha()],
    recibos: [reciboBase({ id: 5, recebimento: 99 })],
    emissores: [emissorBase({ modo: "exportacao" })],
  });
  const p = preparar(c);

  const r = await p.correr();

  assert.deepEqual(r, { criados: 0, enviados: 0, entregues: 0, alertas: 0, esgotadas: 0 });
  assert.equal(recibosDe(c).length, 1);
  assert.equal(reciboDe(c, 5).status, "fila");
  assert.equal(p.cliente.chamadas.emitir.length, 0);
  assert.equal(c.periodos.length, 0);
});

test("executarVarredura: emissor ativo com emissão automática cria os recibos elegíveis e os envia", async () => {
  const c = criarCenario({
    linhas: [linha(), linha({ pagamentoId: 2, recebimentoId: 11, pacienteId: 21, dataPagamento: "2026-12-11" })],
  });
  const p = preparar(c);

  const r = await p.correr();

  assert.deepEqual(r, { criados: 2, enviados: 2, entregues: 0, alertas: 0, esgotadas: 0 });
  assert.equal(p.cliente.chamadas.emitir.length, 2);
  assert.deepEqual(c.periodos, [{ owner: OWNER, dataInicio: "2026-12-01", dataFim: HOJE }]);

  const outra = await p.correr();
  assert.deepEqual(outra, { criados: 0, enviados: 0, entregues: 0, alertas: 0, esgotadas: 0 });
  assert.equal(recibosDe(c).length, 2, "segunda passada não duplica");
});

test("executarVarredura: 'hoje' é o dia de Brasília, mesmo quando em UTC já é o dia seguinte", async () => {
  const c = criarCenario({ linhas: [] });
  // 01:00 UTC de 22/12 = 22:00 de 21/12 em Brasília.
  const p = preparar(c, { extra: { agora: new Date("2026-12-22T01:00:00.000Z") } });

  await p.correr();

  assert.deepEqual(c.periodos, [{ owner: OWNER, dataInicio: "2026-12-01", dataFim: "2026-12-21" }]);
});

test("executarVarredura: emissao_automatica desligada só entrega e alerta; nenhuma criação", async () => {
  const c = criarCenario({
    ambiente: "producao",
    linhas: [linha()],
    recibos: [
      reciboEmitido({ id: 7, recebimento: 99, paciente: 20 }),
      reciboBase({ id: 8, recebimento: 98, status: "erro", erro_mensagem: "CPF inválido", ambiente: "producao" }),
    ],
    emissores: [emissorBase({ emissao_automatica: false, emissor_ambiente: "producao" })],
  });
  const p = preparar(c, { extra: { ambiente: "producao" } });

  const r = await p.correr();

  assert.equal(r.criados, 0);
  assert.equal(c.periodos.length, 0, "não lista nem cria recibo para pagamentos novos");
  assert.equal(recibosDe(c).length, 2);
  assert.equal(r.entregues, 1);
  assert.equal(r.alertas, 1);
  assert.equal(p.envios.emails.length, 2, "e-mail ao pagador e cópia ao profissional");
});

test("executarVarredura: emissao_automatica desligada ainda envia o que já está em fila (R18)", async () => {
  const c = criarCenario({
    recibos: [reciboBase({ id: 5, recebimento: 99 })],
    emissores: [emissorBase({ emissao_automatica: false })],
  });
  const p = preparar(c);

  const r = await p.correr();

  assert.equal(r.criados, 0);
  assert.equal(r.enviados, 1);
  assert.equal(p.cliente.chamadas.emitir.length, 1);
});

// R25: tirar a liberação ou rebaixar o plano para um sem Carnê-Leão para a criação e o envio dos
// recibos, mas o que já foi emitido continua sendo entregue e alertado.
function cenarioComAcessoRevogado(emissor = {}) {
  return criarCenario({
    ambiente: "producao",
    linhas: [linha()],
    recibos: [
      reciboBase({ id: 5, recebimento: 99, ambiente: "producao" }),
      reciboEmitido({ id: 7, recebimento: 98, paciente: 20 }),
      reciboBase({ id: 8, recebimento: 97, status: "erro", erro_mensagem: "CPF inválido", ambiente: "producao" }),
    ],
    emissores: [emissorBase({ emissor_ambiente: "producao", ...emissor })],
  });
}

function assertSoEntregaEAlerta(c, p, r) {
  assert.equal(r.criados, 0, "não cria recibo");
  assert.equal(r.enviados, 0, "não envia o recibo em fila");
  assert.equal(p.cliente.chamadas.emitir.length, 0, "a Rebots nunca é chamada");
  assert.equal(c.periodos.length, 0, "nem lista os pagamentos");
  assert.equal(reciboDe(c, 5).status, "fila");
  assert.equal(recibosDe(c).length, 3);
  assert.equal(r.entregues, 1, "o recibo já emitido segue sendo entregue");
  assert.equal(p.envios.emails.length, 2, "e-mail ao pagador e cópia ao profissional");
  assert.equal(r.alertas, 1, "o erro de recibo segue sendo alertado");
}

test("executarVarredura (R25): emissor sem liberação não recebe criação nem envio, mas a entrega e os alertas seguem", async () => {
  const c = cenarioComAcessoRevogado({ liberado: false });
  const p = preparar(c, { extra: { ambiente: "producao" } });
  assertSoEntregaEAlerta(c, p, await p.correr());
});

test("executarVarredura (R25): plano sem Carnê-Leão (predicado nega) não recebe criação nem envio, mas a entrega e os alertas seguem", async () => {
  const c = cenarioComAcessoRevogado();
  const consultados = [];
  const p = preparar(c, {
    extra: {
      ambiente: "producao",
      acessoPermitido: async (owner) => {
        consultados.push(owner);
        return false;
      },
    },
  });

  assertSoEntregaEAlerta(c, p, await p.correr());
  assert.deepEqual(consultados, [OWNER]);
});

test("executarVarredura (R25): sem o predicado de acesso falha fechado e avisa no log; a entrega e os alertas seguem", async () => {
  const c = cenarioComAcessoRevogado();
  const erros = [];
  const p = preparar(c, {
    extra: { ambiente: "producao", acessoPermitido: undefined, log: { error: (m) => erros.push(m) } },
  });

  assertSoEntregaEAlerta(c, p, await p.correr());
  assert.ok(erros.some((m) => /acesso/i.test(m)), erros.join(" | "));
});

test("executarVarredura (R25): o predicado é consultado por profissional; quem mantém o acesso continua recebendo criação e envio", async () => {
  const c = criarCenario({
    linhas: [linha(), linha({ pagamentoId: 2, _owner: OUTRO_OWNER, recebimentoId: 11, pacienteId: 21 })],
    emissores: [emissorBase(), emissorBase({ owner: OUTRO_OWNER, issuer_code: "psiagente-teste-2" })],
  });
  const p = preparar(c, { extra: { acessoPermitido: async (owner) => owner === OUTRO_OWNER } });

  const r = await p.correr();

  assert.equal(r.criados, 1);
  assert.equal(r.enviados, 1);
  assert.equal(recibosDe(c).length, 1);
  assert.equal(recibosDe(c)[0].owner, OUTRO_OWNER);
});

test("executarVarredura: emissor bloqueado ou ativado em outro ambiente não recebe criação nem envio", async () => {
  for (const emissor of [emissorBase({ bloqueio_codigo: "31" }), emissorBase({ emissor_ambiente: "producao" })]) {
    const c = criarCenario({
      linhas: [linha()],
      recibos: [reciboBase({ id: 5, recebimento: 99 })],
      emissores: [emissor],
    });
    const p = preparar(c);
    const r = await p.correr();
    assert.equal(r.criados, 0);
    assert.equal(r.enviados, 0);
    assert.equal(p.cliente.chamadas.emitir.length, 0);
    assert.equal(recibosDe(c).length, 1);
  }
});

test("executarVarredura: cada profissional usa as próprias linhas e os próprios recibos", async () => {
  const c = criarCenario({
    linhas: [linha({ _owner: OWNER }), linha({ _owner: OUTRO_OWNER, pagamentoId: 2, recebimentoId: 11, pacienteId: 21 })],
    emissores: [emissorBase(), emissorBase({ owner: OUTRO_OWNER, issuer_code: "psiagente-teste-2" })],
  });
  const p = preparar(c);

  const r = await p.correr();

  assert.equal(r.criados, 2);
  assert.equal(r.enviados, 2);
  assert.deepEqual(
    recibosDe(c).map((x) => [x.owner, x.recebimento]).sort(),
    [[OWNER, 10], [OUTRO_OWNER, 11]].sort(),
  );
  assert.deepEqual(p.cliente.chamadas.emitir.map((x) => x.issuerCode).sort(), ["psiagente-teste-1", "psiagente-teste-2"]);
});

test("executarVarredura: sem cliente ou sem ambiente da Rebots pula a criação e o envio, mas entrega e alerta", async () => {
  const c = criarCenario({
    linhas: [linha()],
    recibos: [
      reciboBase({ id: 5, recebimento: 99 }),
      reciboEmitido({ id: 7, recebimento: 98 }),
      reciboBase({ id: 8, recebimento: 97, status: "erro", erro_mensagem: "CPF inválido" }),
    ],
  });
  const p = preparar(c, { extra: { cliente: null, ambiente: null } });

  const r = await p.correr();

  assert.equal(r.criados, 0);
  assert.equal(r.enviados, 0);
  assert.equal(reciboDe(c, 5).status, "fila");
  assert.equal(r.entregues, 1);
  assert.equal(r.alertas, 1);
});

test("executarVarredura: nunca reenvia por conta própria um recibo em erro, nem o reenviável", async () => {
  const c = criarCenario({
    recibos: [
      reciboBase({
        id: 5,
        status: "erro",
        erro_codigo: "31",
        erro_mensagem: "A procuração não foi concedida.",
        erro_reenviavel: true,
      }),
      reciboBase({ id: 6, recebimento: 11, status: "erro", erro_mensagem: "CPF inválido", erro_reenviavel: false }),
    ],
  });
  const p = preparar(c);

  await p.correr();
  await p.correr();

  assert.equal(p.cliente.chamadas.emitir.length, 0);
  assert.equal(reciboDe(c, 5).status, "erro");
  assert.equal(reciboDe(c, 5).erro_reenviavel, true);
  assert.equal(reciboDe(c, 6).status, "erro");
  assert.equal(reciboDe(c, 5).tentativas_envio, 0);
});

// ------------------------------------------------------------------ passo 3: entrega

test("executarVarredura: entrega o recibo emitido em produção, conta 1 tentativa e não repete o que foi enviado", async () => {
  const c = criarCenario({ ambiente: "producao", recibos: [reciboEmitido({ id: 7 })] });
  const p = preparar(c, { extra: { ambiente: "producao" } });

  const r = await p.correr();

  assert.deepEqual(r, { criados: 0, enviados: 0, entregues: 1, alertas: 0, esgotadas: 0 });
  const recibo = reciboDe(c, 7);
  assert.ok(recibo.enviada_email_em);
  assert.ok(recibo.copia_profissional_em);
  assert.equal(recibo.tentativas_entrega, 1);
  assert.deepEqual(p.envios.emails.map((e) => e.to).sort(), ["pagador@example.com", "profissional@example.com"]);

  await p.correr();
  assert.equal(p.envios.emails.length, 2, "nada é reenviado");
});

test("executarVarredura: recibo de sandbox nunca é entregue", async () => {
  const c = criarCenario({ recibos: [reciboEmitido({ id: 7, ambiente: "sandbox" })] });
  const p = preparar(c);

  const r = await p.correr();

  assert.equal(r.entregues, 0);
  assert.equal(p.envios.emails.length, 0);
  assert.equal(p.envios.documentos.length, 0);
  const recibo = reciboDe(c, 7);
  assert.equal(recibo.tentativas_entrega, 0);
  assert.equal(recibo.enviada_email_em, null);
});

test("executarVarredura: só entrega recibo emitido, com PDF e abaixo do limite de tentativas", async () => {
  const c = criarCenario({
    ambiente: "producao",
    recibos: [
      reciboEmitido({ id: 1, recebimento: 11, status: "processando" }),
      reciboEmitido({ id: 2, recebimento: 12, status: "cancelado" }),
      reciboEmitido({ id: 3, recebimento: 13, pdf_base64: null }),
      reciboEmitido({ id: 4, recebimento: 14, tentativas_entrega: 3 }),
    ],
  });
  const p = preparar(c, { extra: { ambiente: "producao" } });

  const r = await p.correr();

  assert.equal(r.entregues, 0);
  assert.equal(p.envios.emails.length, 0);
});

test("executarVarredura: falha de entrega conta tentativas e esgota na terceira, com um único alerta", async () => {
  const c = criarCenario({ ambiente: "producao", recibos: [reciboEmitido({ id: 7 })] });
  const p = preparar(c, {
    envios: criarEnvios({ falhaEmail: () => true }),
    extra: { ambiente: "producao" },
  });

  const um = await p.correr();
  assert.equal(reciboDe(c, 7).tentativas_entrega, 1);
  assert.equal(um.esgotadas, 0);
  assert.equal(um.alertas, 0);
  assert.ok(reciboDe(c, 7).ultimo_erro.startsWith("Falha na entrega ("));

  const dois = await p.correr();
  assert.equal(reciboDe(c, 7).tentativas_entrega, 2);
  assert.equal(dois.alertas, 0);

  const tres = await p.correr();
  assert.equal(reciboDe(c, 7).tentativas_entrega, 3);
  assert.equal(tres.esgotadas, 1);
  assert.equal(tres.alertas, 1);
  assert.equal(p.alertas.enviados.length, 1);
  assert.equal(p.alertas.enviados[0].para, "profissional@example.com");
  assert.ok(reciboDe(c, 7).alertada_em);

  const quatro = await p.correr();
  assert.equal(quatro.alertas, 0);
  assert.equal(quatro.esgotadas, 0);
  assert.equal(p.alertas.enviados.length, 1);
  assert.equal(p.envios.emails.length, 6, "3 tentativas x (pagador + profissional), sem quarta");
});

test("executarVarredura: recibo sem nada a entregar sai da fila em silêncio, sem alerta nem 'esgotada'", async () => {
  const c = criarCenario({
    ambiente: "producao",
    recibos: [reciboEmitido({ id: 7, pagador_email: null, pagador_telefone: null })],
    usuarios: [{ id_user: OWNER, nome: "Ana Profissional", email: null, role: "psicologo" }],
  });
  const p = preparar(c, { extra: { ambiente: "producao" } });

  const r = await p.correr();

  assert.deepEqual(r, { criados: 0, enviados: 0, entregues: 0, alertas: 0, esgotadas: 0 });
  assert.equal(reciboDe(c, 7).tentativas_entrega, 3, "encerrado: não será tentado de novo");
  assert.equal(p.envios.emails.length, 0);
  assert.equal(p.alertas.enviados.length, 0);
});

test("executarVarredura: recibos sem canal pendente não ocupam o lote e não escondem os pendentes", async () => {
  const semNada = Array.from({ length: LIMITE_POR_CATEGORIA + 5 }, (_, i) =>
    reciboEmitido({
      id: i + 1,
      recebimento: 100 + i,
      pagador_email: null,
      pagador_telefone: null,
      copia_profissional_em: "2026-12-15T12:00:00.000Z",
      created_at: "2026-12-01T12:00:00.000Z",
    }),
  );
  const pendente = reciboEmitido({ id: 500, recebimento: 600, created_at: "2026-12-20T12:00:00.000Z" });
  const c = criarCenario({ ambiente: "producao", recibos: [...semNada, pendente] });
  const p = preparar(c, { extra: { ambiente: "producao" } });

  const r = await p.correr();

  assert.equal(r.entregues, 1);
  assert.ok(reciboDe(c, 500).enviada_email_em);
  assert.ok(semNada.every((s) => reciboDe(c, s.id).tentativas_entrega === 0), "os sem canal pendente nem foram tocados");
});

test("executarVarredura: respeita o limite por execução na entrega", async () => {
  const muitos = Array.from({ length: LIMITE_POR_CATEGORIA + 4 }, (_, i) =>
    reciboEmitido({
      id: i + 1,
      recebimento: 100 + i,
      pagador_telefone: null,
      copia_profissional_em: "2026-12-15T12:00:00.000Z",
    }),
  );
  const c = criarCenario({ ambiente: "producao", recibos: muitos });
  const p = preparar(c, { extra: { ambiente: "producao" } });

  const r = await p.correr();
  assert.equal(r.entregues, LIMITE_POR_CATEGORIA);

  const seguinte = await p.correr();
  assert.equal(seguinte.entregues, 4, "o resto sai na execução seguinte");
});

test("executarVarredura: tentativa só é contada se ninguém mexeu na contagem no meio (otimista)", async () => {
  const c = criarCenario({ ambiente: "producao", recibos: [reciboEmitido({ id: 7 })] });
  const envios = criarEnvios({
    aoEnviarEmail: async () => {
      reciboDe(c, 7).tentativas_entrega = 2; // outro processo contou antes
    },
  });
  const p = preparar(c, { envios, extra: { ambiente: "producao" } });

  await p.correr();

  assert.equal(reciboDe(c, 7).tentativas_entrega, 2);
});

// ------------------------------------------------------------------ passo 4: alertas

test("executarVarredura: alerta o profissional uma vez por recibo em erro e grava alertada_em", async () => {
  const c = criarCenario({
    recibos: [
      reciboBase({ id: 5, status: "erro", erro_mensagem: "O CPF do pagador não existe na Receita.", erro_codigo: "50" }),
      reciboBase({ id: 6, recebimento: 11, status: "fila" }),
    ],
    emissores: [emissorBase({ modo: "exportacao" })],
  });
  const p = preparar(c);

  const um = await p.correr();
  assert.equal(um.alertas, 1);
  assert.equal(p.alertas.enviados.length, 1);
  assert.equal(p.alertas.enviados[0].para, "profissional@example.com");
  assert.ok(p.alertas.enviados[0].html.includes("O CPF do pagador não existe na Receita."));
  assert.ok(reciboDe(c, 5).alertada_em);
  assert.equal(reciboDe(c, 6).alertada_em, null);

  const dois = await p.correr();
  assert.equal(dois.alertas, 0);
  assert.equal(p.alertas.enviados.length, 1);
});

test("executarVarredura: processando há mais de 26 h gera alerta; há 25 h, não", async () => {
  const c = criarCenario({
    recibos: [
      reciboBase({ id: 1, recebimento: 11, status: "processando", updated_at: horasAntes(27) }),
      reciboBase({ id: 2, recebimento: 12, status: "processando", updated_at: horasAntes(25) }),
    ],
    emissores: [emissorBase({ modo: "exportacao" })],
  });
  const p = preparar(c);

  const r = await p.correr();

  assert.equal(r.alertas, 1);
  assert.ok(reciboDe(c, 1).alertada_em);
  assert.equal(reciboDe(c, 2).alertada_em, null);
  assert.equal(reciboDe(c, 1).status, "processando", "a varredura só avisa, nunca mexe no recibo");
  assert.equal(p.cliente.chamadas.emitir.length, 0);
});

test("executarVarredura: entrega esgotada (tentativas_entrega = 3) gera um único alerta mesmo em duas execuções", async () => {
  const c = criarCenario({
    ambiente: "producao",
    recibos: [reciboEmitido({ id: 7, tentativas_entrega: 3, ultimo_erro: FALHA_ENTREGA })],
  });
  const p = preparar(c, { extra: { ambiente: "producao" } });

  const um = await p.correr();
  const dois = await p.correr();

  assert.equal(um.alertas, 1);
  assert.equal(dois.alertas, 0);
  assert.equal(p.alertas.enviados.length, 1);
  assert.equal(p.envios.emails.length, 0, "limite atingido: não tenta entregar de novo");
});

test("executarVarredura: esgotada sem falha de entrega (erro de cancelamento ou silêncio) não alerta, nem trava o lote", async () => {
  const silenciosos = Array.from({ length: 12 }, (_, i) =>
    reciboEmitido({
      id: i + 1,
      recebimento: 100 + i,
      tentativas_entrega: 3,
      ultimo_erro: i % 2 === 0 ? ERRO_DE_CANCELAMENTO : null,
    }),
  );
  const esgotado = reciboEmitido({ id: 900, recebimento: 900, tentativas_entrega: 3, ultimo_erro: FALHA_ENTREGA });
  const c = criarCenario({ ambiente: "producao", recibos: [...silenciosos, esgotado] });
  // Páginas de 5: o recibo esgotado está várias páginas depois dos que não servem.
  const p = preparar(c, { extra: { ambiente: "producao", tamanhoPagina: 5 } });

  const r = await p.correr();

  assert.equal(r.alertas, 1);
  assert.ok(reciboDe(c, 900).alertada_em);
  assert.ok(silenciosos.every((s) => reciboDe(c, s.id).alertada_em === null));
});

test("executarVarredura: profissional sem e-mail não recebe alerta, mas alertada_em é gravado", async () => {
  const c = criarCenario({
    recibos: [reciboBase({ id: 5, status: "erro", erro_mensagem: "CPF inválido" })],
    usuarios: [{ id_user: OWNER, nome: "Ana Profissional", email: null, role: "psicologo" }],
    emissores: [emissorBase({ modo: "exportacao" })],
  });
  const p = preparar(c);

  const r = await p.correr();
  await p.correr();

  assert.equal(r.alertas, 0);
  assert.equal(p.alertas.enviados.length, 0);
  assert.ok(reciboDe(c, 5).alertada_em);
});

test("executarVarredura: envio do alerta que falha não derruba a varredura e alertada_em é gravado mesmo assim", async () => {
  const c = criarCenario({
    recibos: [
      reciboBase({ id: 5, status: "erro", erro_mensagem: "CPF inválido" }),
      reciboBase({ id: 6, recebimento: 11, status: "erro", erro_mensagem: "CPF inválido" }),
    ],
    emissores: [emissorBase({ modo: "exportacao" })],
  });
  const p = preparar(c, { alertas: criarAlertas({ falhar: true }) });

  const r = await p.correr();

  assert.equal(r.alertas, 2);
  assert.equal(p.alertas.enviados.length, 2, "tentou os dois");
  assert.ok(reciboDe(c, 5).alertada_em && reciboDe(c, 6).alertada_em);
  assert.equal((await p.correr()).alertas, 0, "não repete na hora seguinte");
});

test("executarVarredura: erro de escopo plataforma também avisa os administradores, agrupado por código (R10)", async () => {
  const c = criarCenario({
    recibos: [
      reciboBase({ id: 1, recebimento: 11, status: "erro", erro_codigo: "30", erro_mensagem: "O certificado expirou." }),
      reciboBase({ id: 2, recebimento: 12, status: "erro", erro_codigo: "30", erro_mensagem: "O certificado expirou." }),
      reciboBase({ id: 3, recebimento: 13, status: "erro", erro_codigo: "50", erro_mensagem: "CPF do pagador inválido." }),
      reciboBase({ id: 4, recebimento: 14, status: "erro", erro_codigo: "RECEIPT_ERROR_021", erro_mensagem: "Recusado." }),
    ],
    usuarios: [
      { id_user: OWNER, nome: "Ana Profissional", email: "profissional@example.com", role: "psicologo" },
      { id_user: ADMIN_ID, nome: "Admin Teste", email: "admin@example.com", role: "admin" },
      { id_user: "88888888-8888-4888-8888-888888888888", nome: "Admin Sem Email", email: null, role: "admin" },
    ],
    emissores: [emissorBase({ modo: "exportacao" })],
  });
  const p = preparar(c);

  const r = await p.correr();

  assert.equal(r.alertas, 4, "o resumo conta só os alertas aos profissionais");
  const aoProfissional = p.alertas.enviados.filter((a) => a.para === "profissional@example.com");
  const aoAdmin = p.alertas.enviados.filter((a) => a.para === "admin@example.com");
  assert.equal(aoProfissional.length, 4);
  assert.equal(aoAdmin.length, 1, "um e-mail ao admin para os dois recibos do código 30");
  assert.ok(aoAdmin[0].subject.includes("30"));
  assert.match(aoAdmin[0].html, /Recibo 1\b/);
  assert.match(aoAdmin[0].html, /Recibo 2\b/);
  assert.doesNotMatch(aoAdmin[0].html, /Recibo 3\b/);
  assert.equal(p.alertas.enviados.length, 5);

  await p.correr();
  assert.equal(p.alertas.enviados.length, 5, "nada se repete na passada seguinte");
});

test("executarVarredura: falha ao avisar os administradores não derruba a varredura", async () => {
  const c = criarCenario({
    recibos: [reciboBase({ id: 1, status: "erro", erro_codigo: "32", erro_mensagem: "Caixa postal com pendências." })],
    emissores: [emissorBase({ modo: "exportacao" })],
  });
  const enviados = [];
  const enviarAlerta = async (mensagem) => {
    enviados.push(mensagem);
    if (mensagem.para === "admin@example.com") throw new Error("resend caiu");
  };
  const p = preparar(c, { extra: { enviarAlerta } });

  const r = await p.correr();

  assert.equal(r.alertas, 1);
  assert.equal(enviados.length, 2);
  assert.ok(reciboDe(c, 1).alertada_em);
});

test("executarVarredura: escreve updated_at em tudo o que altera", async () => {
  const c = criarCenario({
    ambiente: "producao",
    recibos: [reciboEmitido({ id: 7 }), reciboBase({ id: 8, recebimento: 11, status: "erro", erro_mensagem: "CPF inválido" })],
    emissores: [emissorBase({ modo: "exportacao" })],
  });
  const p = preparar(c, { extra: { ambiente: "producao" } });
  const antes = reciboDe(c, 7).updated_at;

  await p.correr();

  assert.notEqual(reciboDe(c, 7).updated_at, antes);
  assert.notEqual(reciboDe(c, 8).updated_at, "2026-12-10T12:00:00.000Z");
});

// ------------------------------------------------------------------ corrida com a entrega do callback

// Faz o "after() do callback" reivindicar os canais do recibo no instante em que a varredura
// tenta reivindicar o primeiro (entre a leitura da varredura e o claim dela): o claim da
// varredura perde, o que dá "pulado" em todos os canais.
function comEntregaConcorrente(supabase, tabelas) {
  let feito = false;
  const instante = "2026-12-21T14:59:59.500Z";
  return {
    ...supabase,
    from(nome) {
      const consulta = supabase.from(nome);
      if (nome !== "ReciboReceitaSaude") return consulta;
      const original = consulta.executar.bind(consulta);
      consulta.executar = () => {
        if (!feito && consulta.op === "update" && "enviada_email_em" in consulta.patch) {
          feito = true;
          for (const r of tabelas.ReciboReceitaSaude) {
            r.enviada_email_em = instante;
            r.copia_profissional_em = instante;
            r.updated_at = instante;
          }
        }
        return original();
      };
      return consulta;
    },
  };
}

test("executarVarredura: tudo 'pulado' porque a entrega do callback reivindicou os canais NÃO encerra o recibo; se ela falhar, a próxima varredura tenta de novo", async () => {
  const c = criarCenario({
    ambiente: "producao",
    recibos: [reciboEmitido({ id: 7, emitido_em: horasAntes(1) })],
  });
  const p = preparar(c, { extra: { ambiente: "producao" } });

  const r = await executarVarredura(comEntregaConcorrente(c.supabase, c.tabelas), p.deps);

  assert.equal(r.entregues, 0);
  assert.equal(p.envios.emails.length, 0, "a varredura não enviou nada: os canais eram da outra entrega");
  assert.equal(reciboDe(c, 7).tentativas_entrega, 0, "a tentativa não foi consumida nem o recibo encerrado");

  // A entrega do callback falhou e devolveu os canais (como entregarRecibo faz).
  Object.assign(reciboDe(c, 7), {
    enviada_email_em: null,
    copia_profissional_em: null,
    updated_at: "2026-12-21T15:00:01.000Z",
    ultimo_erro: FALHA_ENTREGA,
  });
  const depois = await p.correr();

  assert.equal(depois.entregues, 1, "ainda há tentativas: o recibo é entregue na varredura seguinte");
  assert.equal(reciboDe(c, 7).tentativas_entrega, 1);
  assert.deepEqual(p.envios.emails.map((e) => e.to).sort(), ["pagador@example.com", "profissional@example.com"]);
});

// Faz falhar, uma vez, a leitura do recibo que entregarRecibo faz (a única consulta ao recibo que
// termina em maybeSingle); as consultas da própria varredura seguem funcionando.
const MENSAGEM_DO_BANCO = "valor-secreto-do-banco";
function comFalhaNaLeituraDoRecibo(supabase) {
  let restantes = 1;
  return {
    ...supabase,
    from(nome) {
      const consulta = supabase.from(nome);
      if (nome !== "ReciboReceitaSaude") return consulta;
      const original = consulta.executar.bind(consulta);
      consulta.executar = () => {
        if (restantes > 0 && consulta.op === "select" && consulta.terminal === "maybeSingle") {
          restantes -= 1;
          return { data: null, error: { code: "XX000", message: MENSAGEM_DO_BANCO } };
        }
        return original();
      };
      return consulta;
    },
  };
}

test("executarVarredura: erro de banco ao ler o recibo na entrega NÃO encerra o recibo nem consome tentativa; a varredura seguinte entrega", async () => {
  const c = criarCenario({
    ambiente: "producao",
    recibos: [reciboEmitido({ id: 7, emitido_em: horasAntes(1), tentativas_entrega: 1 })],
  });
  const p = preparar(c, { extra: { ambiente: "producao" } });
  const linhasDeLog = [];
  p.deps.entrega = { ...p.deps.entrega, log: { error: (m) => linhasDeLog.push(String(m)) } };
  const antes = structuredClone(reciboDe(c, 7));

  const r = await executarVarredura(comFalhaNaLeituraDoRecibo(c.supabase), p.deps);

  assert.equal(r.entregues, 0);
  assert.equal(r.esgotadas, 0);
  assert.equal(p.envios.emails.length, 0);
  assert.deepEqual(reciboDe(c, 7), antes, "nem a tentativa nem o updated_at mudaram: não foi encerrado em silêncio");
  assert.equal(p.alertas.enviados.length, 0);
  assert.ok(linhasDeLog.some((l) => l.includes("[receita-saude/entrega]") && l.includes("XX000")), linhasDeLog.join(" | "));
  assert.ok(linhasDeLog.every((l) => !l.includes(MENSAGEM_DO_BANCO)), "o texto do banco não vai para o log");

  const depois = await p.correr();

  assert.equal(depois.entregues, 1, "o banco voltou: o recibo é entregue");
  assert.equal(reciboDe(c, 7).tentativas_entrega, 2);
  assert.deepEqual(p.envios.emails.map((e) => e.to).sort(), ["pagador@example.com", "profissional@example.com"]);
});

test("executarVarredura (R28): erro de banco ao ler o profissional na entrega NÃO consome tentativa nem esgota o recibo em silêncio; a varredura seguinte entrega", async () => {
  const c = criarCenario({
    ambiente: "producao",
    recibos: [reciboEmitido({ id: 7, emitido_em: horasAntes(1), tentativas_entrega: 2 })],
  });
  const p = preparar(c, { extra: { ambiente: "producao" } });
  const linhasDeLog = [];
  p.deps.entrega = { ...p.deps.entrega, log: { error: (m) => linhasDeLog.push(String(m)) } };
  const antes = structuredClone(reciboDe(c, 7));
  let falhou = false;
  const supabase = {
    ...c.supabase,
    from(nome) {
      const consulta = c.supabase.from(nome);
      if (nome !== "Usuarios") return consulta;
      const original = consulta.executar.bind(consulta);
      consulta.executar = () => {
        if (!falhou && consulta.terminal === "maybeSingle") {
          falhou = true;
          return { data: null, error: { code: "XX000", message: MENSAGEM_DO_BANCO } };
        }
        return original();
      };
      return consulta;
    },
  };

  const r = await executarVarredura(supabase, p.deps);

  assert.equal(r.entregues, 0);
  assert.equal(r.esgotadas, 0);
  assert.equal(p.envios.emails.length, 0);
  assert.deepEqual(reciboDe(c, 7), antes, "nem a tentativa (já era a 3ª) nem ultimo_erro nem updated_at mudaram");
  assert.equal(p.alertas.enviados.length, 0);
  assert.ok(linhasDeLog.some((l) => l.includes("[receita-saude/entrega]") && l.includes("XX000")), linhasDeLog.join(" | "));
  assert.ok(linhasDeLog.every((l) => !l.includes(MENSAGEM_DO_BANCO)));

  const depois = await executarVarredura(supabase, p.deps);

  assert.equal(depois.entregues, 1, "o banco voltou: o recibo é entregue");
  assert.equal(reciboDe(c, 7).tentativas_entrega, 3);
});

test("executarVarredura: recibo que sumiu entre a leitura da varredura e a entrega continua 'pulado' e não é recriado nem alterado", async () => {
  const c = criarCenario({
    ambiente: "producao",
    recibos: [reciboEmitido({ id: 7, emitido_em: horasAntes(1) })],
  });
  const p = preparar(c, { extra: { ambiente: "producao" } });
  // Some logo depois de a varredura listar os candidatos: a leitura da entrega não acha a linha.
  const supabase = {
    ...c.supabase,
    from(nome) {
      const consulta = c.supabase.from(nome);
      if (nome !== "ReciboReceitaSaude") return consulta;
      const original = consulta.executar.bind(consulta);
      consulta.executar = () => {
        if (consulta.op === "select" && consulta.terminal === "maybeSingle") c.tabelas.ReciboReceitaSaude.length = 0;
        return original();
      };
      return consulta;
    },
  };

  const r = await executarVarredura(supabase, p.deps);

  assert.equal(r.entregues, 0);
  assert.equal(p.envios.emails.length, 0);
  assert.equal(c.tabelas.ReciboReceitaSaude.length, 0);
});

test("executarVarredura: recibo cujos canais foram reivindicados e entregues pela outra entrega some do lote sozinho, sem consumir tentativa", async () => {
  const c = criarCenario({
    ambiente: "producao",
    // Sem telefone: não sobra canal "pendente" que só a regra de opt-in impediria (esse sim encerraria em silêncio).
    recibos: [reciboEmitido({ id: 7, emitido_em: horasAntes(1), pagador_telefone: null })],
  });
  const p = preparar(c, { extra: { ambiente: "producao" } });

  await executarVarredura(comEntregaConcorrente(c.supabase, c.tabelas), p.deps);
  const depois = await p.correr();

  assert.equal(depois.entregues, 0, "tudo já enviado: não é mais candidato");
  assert.equal(p.envios.emails.length, 0);
  assert.equal(reciboDe(c, 7).tentativas_entrega, 0);
});

test("executarVarredura: não entrega recibo emitido há menos de 5 minutos (a entrega do callback ainda está em curso)", async () => {
  const minutosAntes = (min) => new Date(AGORA.getTime() - min * 60 * 1000).toISOString();
  const c = criarCenario({
    ambiente: "producao",
    recibos: [
      reciboEmitido({ id: 7, recebimento: 11, emitido_em: minutosAntes(2) }),
      reciboEmitido({ id: 8, recebimento: 12, emitido_em: minutosAntes(6) }),
      reciboEmitido({ id: 9, recebimento: 13, emitido_em: null }), // sem data: não pode ficar de fora para sempre
    ],
  });
  const p = preparar(c, { extra: { ambiente: "producao" } });

  const r = await p.correr();

  assert.equal(r.entregues, 2);
  assert.equal(reciboDe(c, 7).tentativas_entrega, 0, "recente: fica para a próxima varredura");
  assert.equal(reciboDe(c, 7).enviada_email_em, null);
  assert.equal(reciboDe(c, 8).tentativas_entrega, 1);
  assert.equal(reciboDe(c, 9).tentativas_entrega, 1);

  // Passados os 5 minutos, o recente entra.
  const mais = await executarVarredura(c.supabase, { ...p.deps, agora: new Date(AGORA.getTime() + 4 * 60 * 1000) });
  assert.equal(mais.entregues, 1);
  assert.equal(reciboDe(c, 7).tentativas_entrega, 1);
});

test("executarVarredura: exatamente 5 minutos de emitido já entra", async () => {
  const c = criarCenario({
    ambiente: "producao",
    recibos: [reciboEmitido({ id: 7, emitido_em: new Date(AGORA.getTime() - 5 * 60 * 1000).toISOString() })],
  });
  const p = preparar(c, { extra: { ambiente: "producao" } });
  assert.equal((await p.correr()).entregues, 1);
});

// ------------------------------------------------------------------ emissores em páginas

function variosEmissores(n) {
  const dono = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
  const donos = Array.from({ length: n }, (_, i) => dono(i + 1));
  return {
    emissores: donos.map((owner, i) => emissorBase({ owner, issuer_code: `psiagente-teste-${i + 1}` })),
    recibos: donos.map((owner, i) => reciboBase({ id: i + 1, owner, recebimento: 100 + i, paciente: 20 })),
    donos,
  };
}

test("executarVarredura: lista os emissores em páginas, então o teto de linhas do PostgREST não deixa profissional de fora", async () => {
  const { emissores, recibos } = variosEmissores(7);
  const c = criarCenario({ emissores, recibos, maxLinhas: 3 });
  const p = preparar(c);

  const r = await p.correr();

  assert.equal(r.enviados, 7, "todos os 7 profissionais foram atendidos, com teto de 3 linhas por resposta");
  assert.equal(p.cliente.chamadas.emitir.length, 7);
});

test("executarVarredura: paginação dos emissores com página menor que o total e sem teto no servidor", async () => {
  const { emissores, recibos } = variosEmissores(5);
  const c = criarCenario({ emissores, recibos });
  const p = preparar(c, { extra: { tamanhoPagina: 2 } });

  const r = await p.correr();

  assert.equal(r.enviados, 5);
  assert.deepEqual(
    p.cliente.chamadas.emitir.map((x) => x.issuerCode).sort(),
    ["psiagente-teste-1", "psiagente-teste-2", "psiagente-teste-3", "psiagente-teste-4", "psiagente-teste-5"],
    "nenhum emissor repetido nem omitido entre as páginas",
  );
});
