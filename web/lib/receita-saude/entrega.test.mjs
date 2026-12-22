import test from "node:test";
import assert from "node:assert/strict";
import { criarFakeSupabase } from "./_fake-supabase.mjs";
import { entregarRecibo, entregaDevidaAposCallback } from "./entrega.js";

// Dados fictícios (o repositório é público).
const PDF = "UERGLWZpY3RpY2lv";
const ATUALIZADO_ANTES = "2027-01-10T12:00:00.000Z";
const TODOS_PULADOS = { email: "pulado", whatsapp: "pulado", copia: "pulado" };
const TODOS_ADIADOS = { email: "adiado", whatsapp: "adiado", copia: "adiado" };
const TODOS_ENVIADOS = { email: "enviado", whatsapp: "enviado", copia: "enviado" };
const ERRO_DE_CANCELAMENTO = "Não foi possível cancelar o recibo. O prazo de cancelamento terminou.";

function criarCenario({ recibo = {}, usuario = {}, paciente = {} } = {}) {
  const fake = criarFakeSupabase({
    ReciboReceitaSaude: [
      {
        id: 7,
        owner: "dono-1",
        paciente: 5,
        status: "emitido",
        ambiente: "producao",
        pdf_base64: PDF,
        pagador_nome: "Maria Pagadora",
        pagador_email: "pagador@example.com",
        pagador_telefone: "(11) 99999-0000",
        valor: 150,
        data_pagamento: "2027-01-10",
        enviada_email_em: null,
        enviada_whatsapp_em: null,
        copia_profissional_em: null,
        ultimo_erro: null,
        tentativas_entrega: 0,
        updated_at: ATUALIZADO_ANTES,
        ...recibo,
      },
    ],
    Usuarios: [{ id_user: "dono-1", nome: "Ana Profissional", email: "profissional@example.com", ...usuario }],
    Paciente: [{ id: 5, whatsapp_lembrete_opt_in: true, ...paciente }],
  });
  return { fake, recibo: () => fake.tabelas.ReciboReceitaSaude[0] };
}

// Envios injetados. Cada envio espera um turno do laço de eventos (como a rede de verdade).
// `emails`, `documentos` e `textos` guardam as TENTATIVAS, inclusive as que falharam.
function criarEnvios({ falhaEmail = () => false, falhaDocumento = false, antesDoEmail, duranteDocumento } = {}) {
  const envios = { emails: [], documentos: [], textos: [] };
  return {
    envios,
    enviarEmail: async (mensagem) => {
      envios.emails.push(mensagem);
      await new Promise((resolver) => setImmediate(resolver));
      await antesDoEmail?.(mensagem);
      if (falhaEmail(mensagem)) throw new Error("smtp caiu");
    },
    enviarDocumento: async (documento) => {
      envios.documentos.push(documento);
      await new Promise((resolver) => setImmediate(resolver));
      await duranteDocumento?.(documento);
      return { error: falhaDocumento ? new Error("evolution caiu") : null };
    },
    enviarTexto: async (texto) => {
      envios.textos.push(texto);
      return { error: null };
    },
  };
}

function criarLog() {
  const linhas = [];
  return { linhas, error: (m) => linhas.push(String(m)), warn: (m) => linhas.push(String(m)), info: (m) => linhas.push(String(m)) };
}

// Consulta que só responde com erro (para simular banco fora do ar).
function consultaComErro(erro) {
  const c = {
    eq: () => c,
    is: () => c,
    select: () => c,
    maybeSingle: () => c,
    then: (resolver, rejeitar) => Promise.resolve({ data: null, error: erro }).then(resolver, rejeitar),
  };
  return c;
}

async function entregar(cenario, envios = criarEnvios(), extras = {}) {
  return entregarRecibo(cenario.fake, 7, { ...envios, log: criarLog(), ...extras });
}

const contadores = (envios) => ({
  emails: envios.envios.emails.length,
  documentos: envios.envios.documentos.length,
  textos: envios.envios.textos.length,
});

test("produção: e-mail ao pagador com o PDF, WhatsApp como documento e cópia ao profissional", async () => {
  const cenario = criarCenario({ usuario: { nome: "Ana Profissional" } });
  const envios = criarEnvios();
  const resultado = await entregar(cenario, envios);

  assert.deepEqual(resultado, TODOS_ENVIADOS);

  // E-mail ao pagador e e-mail separado (cópia) ao profissional, ambos com o PDF anexo.
  assert.equal(envios.envios.emails.length, 2);
  const [aoPagador, aoProfissional] = envios.envios.emails;
  assert.equal(aoPagador.to, "pagador@example.com");
  assert.match(aoPagador.subject, /^Recibo do Receita Saúde/);
  assert.match(aoPagador.html, /Maria Pagadora/);
  assert.deepEqual(aoPagador.attachments, [{ filename: "recibo-receita-saude.pdf", content: PDF }]);

  assert.equal(aoProfissional.to, "profissional@example.com");
  assert.match(aoProfissional.subject, /^Cópia do recibo do Receita Saúde/);
  assert.match(aoProfissional.html, /150,00/);
  assert.match(aoProfissional.html, /10\/01\/2027/);
  assert.deepEqual(aoProfissional.attachments, [{ filename: "recibo-receita-saude.pdf", content: PDF }]);

  // WhatsApp: documento PDF com a legenda do recibo, nunca texto.
  assert.deepEqual(envios.envios.documentos, [
    {
      numero: "5511999990000",
      base64: PDF,
      nomeArquivo: "recibo-receita-saude.pdf",
      legenda: "Recibo do Receita Saúde referente ao seu atendimento com Ana Profissional.",
    },
  ]);
  assert.equal(envios.envios.textos.length, 0);

  const linha = cenario.recibo();
  assert.ok(linha.enviada_email_em);
  assert.ok(linha.enviada_whatsapp_em);
  assert.ok(linha.copia_profissional_em);
  assert.equal(linha.ultimo_erro, null);
  assert.notEqual(linha.updated_at, ATUALIZADO_ANTES);
  assert.equal(linha.tentativas_entrega, 0, "contar tentativas é do reprocessador, não desta função");
});

test("segunda chamada: tudo pulado e nada é reenviado", async () => {
  const cenario = criarCenario();
  const envios = criarEnvios();
  assert.deepEqual(await entregar(cenario, envios), TODOS_ENVIADOS);
  const antes = contadores(envios);

  assert.deepEqual(await entregar(cenario, envios), TODOS_PULADOS);
  assert.deepEqual(contadores(envios), antes);
});

test("Review Focus 2: recibo de sandbox nunca chega ao paciente nem ao profissional e nada é gravado", async () => {
  const cenario = criarCenario({ recibo: { ambiente: "sandbox" } });
  const antes = structuredClone(cenario.recibo());
  const envios = criarEnvios();

  assert.deepEqual(await entregar(cenario, envios), TODOS_PULADOS);
  assert.deepEqual(contadores(envios), { emails: 0, documentos: 0, textos: 0 });
  assert.deepEqual(cenario.recibo(), antes, "nenhuma coluna do recibo muda");
  assert.deepEqual(cenario.fake.operacoes, [], "nenhuma escrita (nem reivindicação) no banco");
});

test("só entrega recibo emitido: qualquer outro estado fica pulado", async () => {
  for (const status of ["fila", "processando", "erro", "cancelando", "cancelado"]) {
    const cenario = criarCenario({ recibo: { status } });
    const envios = criarEnvios();
    assert.deepEqual(await entregar(cenario, envios), TODOS_PULADOS, status);
    assert.deepEqual(contadores(envios), { emails: 0, documentos: 0, textos: 0 }, status);
    assert.deepEqual(cenario.fake.operacoes, [], status);
  }
});

test("recibo inexistente: tudo pulado", async () => {
  const cenario = criarCenario();
  const resultado = await entregarRecibo(cenario.fake, 999, { ...criarEnvios(), log: criarLog() });
  assert.deepEqual(resultado, TODOS_PULADOS);
});

test("sem PDF: tudo pulado, nada reivindicado nem enviado", async () => {
  for (const pdf_base64 of [null, "", "   "]) {
    const cenario = criarCenario({ recibo: { pdf_base64 } });
    const envios = criarEnvios();
    assert.deepEqual(await entregar(cenario, envios), TODOS_PULADOS);
    assert.deepEqual(contadores(envios), { emails: 0, documentos: 0, textos: 0 });
    assert.deepEqual(cenario.fake.operacoes, []);
  }
});

test("pagador sem e-mail: e-mail pulado, mas a cópia ao profissional é enviada", async () => {
  const cenario = criarCenario({ recibo: { pagador_email: null } });
  const envios = criarEnvios();
  assert.deepEqual(await entregar(cenario, envios), { email: "pulado", whatsapp: "enviado", copia: "enviado" });
  assert.deepEqual(
    envios.envios.emails.map((e) => e.to),
    ["profissional@example.com"],
  );
  assert.equal(cenario.recibo().enviada_email_em, null);
  assert.ok(cenario.recibo().copia_profissional_em);
});

test("profissional sem e-mail: sem cópia, o pagador recebe normalmente", async () => {
  const cenario = criarCenario({ usuario: { email: null } });
  const envios = criarEnvios();
  assert.deepEqual(await entregar(cenario, envios), { email: "enviado", whatsapp: "enviado", copia: "pulado" });
  assert.equal(cenario.recibo().copia_profissional_em, null);
});

test("e-mail do pagador e do profissional são aparados antes de virar destinatário", async () => {
  const cenario = criarCenario({
    recibo: { pagador_email: "  pagador@example.com \n" },
    usuario: { email: "\t profissional@example.com  " },
  });
  const envios = criarEnvios();
  assert.deepEqual(await entregar(cenario, envios), TODOS_ENVIADOS);
  assert.deepEqual(
    envios.envios.emails.map((e) => e.to),
    ["pagador@example.com", "profissional@example.com"],
  );
});

test("data do pagamento é um DATE (YYYY-MM-DD) e o valor é numérico, sem deslocar o dia", async () => {
  const cenario = criarCenario({ recibo: { valor: "1234.5", data_pagamento: "2027-03-01" } });
  const envios = criarEnvios();
  await entregar(cenario, envios);
  const copia = envios.envios.emails.find((e) => e.to === "profissional@example.com");
  assert.match(copia.html, /1\.234,50/);
  assert.match(copia.html, /01\/03\/2027/);
});

test("falha do e-mail ao pagador: reivindicação liberada, erro gravado e a cópia ainda é enviada", async () => {
  const cenario = criarCenario();
  const envios = criarEnvios({ falhaEmail: (m) => m.to === "pagador@example.com" });
  const resultado = await entregar(cenario, envios);

  assert.deepEqual(resultado, { email: "falhou", whatsapp: "enviado", copia: "enviado" });
  assert.equal(cenario.recibo().enviada_email_em, null);
  assert.ok(cenario.recibo().enviada_whatsapp_em);
  assert.ok(cenario.recibo().copia_profissional_em);
  assert.equal(cenario.recibo().ultimo_erro, "Falha na entrega (e-mail: smtp caiu)");
});

test("falha da cópia ao profissional não impede o e-mail ao pagador", async () => {
  const cenario = criarCenario();
  const envios = criarEnvios({ falhaEmail: (m) => m.to === "profissional@example.com" });
  const resultado = await entregar(cenario, envios);

  assert.deepEqual(resultado, { email: "enviado", whatsapp: "enviado", copia: "falhou" });
  assert.ok(cenario.recibo().enviada_email_em);
  assert.equal(cenario.recibo().copia_profissional_em, null);
  assert.equal(cenario.recibo().ultimo_erro, "Falha na entrega (cópia ao profissional: smtp caiu)");
});

test("falha do WhatsApp (erro devolvido pela API): reivindicação liberada e os e-mails seguem", async () => {
  const cenario = criarCenario();
  const envios = criarEnvios({ falhaDocumento: true });
  const resultado = await entregar(cenario, envios);

  assert.deepEqual(resultado, { email: "enviado", whatsapp: "falhou", copia: "enviado" });
  assert.equal(cenario.recibo().enviada_whatsapp_em, null);
  assert.match(cenario.recibo().ultimo_erro, /^Falha na entrega \(WhatsApp: evolution caiu\)$/);
});

test("várias falhas ficam juntas em ultimo_erro, no formato da NFS-e", async () => {
  const cenario = criarCenario();
  const envios = criarEnvios({ falhaEmail: () => true, falhaDocumento: true });
  assert.deepEqual(await entregar(cenario, envios), { email: "falhou", whatsapp: "falhou", copia: "falhou" });
  assert.equal(
    cenario.recibo().ultimo_erro,
    "Falha na entrega (e-mail: smtp caiu; WhatsApp: evolution caiu; cópia ao profissional: smtp caiu)",
  );
  assert.equal(cenario.recibo().enviada_email_em, null);
  assert.equal(cenario.recibo().enviada_whatsapp_em, null);
  assert.equal(cenario.recibo().copia_profissional_em, null);
});

test("WhatsApp só com opt-in vigente do paciente do recibo (lido na hora)", async () => {
  const cenario = criarCenario({ paciente: { whatsapp_lembrete_opt_in: false } });
  // Outro paciente com opt-in não vale para este recibo.
  cenario.fake.tabelas.Paciente.push({ id: 9, whatsapp_lembrete_opt_in: true });
  const envios = criarEnvios();

  assert.deepEqual(await entregar(cenario, envios), { email: "enviado", whatsapp: "pulado", copia: "enviado" });
  assert.equal(envios.envios.documentos.length, 0);
  assert.equal(cenario.recibo().enviada_whatsapp_em, null);
});

test("telefone que não normaliza: WhatsApp não é tentado e os e-mails seguem", async () => {
  // canaisDoRecibo (Tarefa 6) já exclui o telefone inutilizável: o canal fica pulado,
  // sem reivindicar nada, e não vira "falha" repetida que nenhuma tentativa resolve.
  for (const pagador_telefone of ["12345", null, ""]) {
    const cenario = criarCenario({ recibo: { pagador_telefone } });
    const envios = criarEnvios();
    assert.deepEqual(await entregar(cenario, envios), { email: "enviado", whatsapp: "pulado", copia: "enviado" });
    assert.equal(envios.envios.documentos.length, 0);
    assert.equal(cenario.recibo().enviada_whatsapp_em, null);
    assert.equal(cenario.recibo().ultimo_erro, null);
  }
});

test("telefone com DDI e máscara é normalizado antes do envio", async () => {
  const cenario = criarCenario({ recibo: { pagador_telefone: "+55 (11) 99999-0000" } });
  const envios = criarEnvios();
  await entregar(cenario, envios);
  assert.equal(envios.envios.documentos[0].numero, "5511999990000");
});

test("falha ao reivindicar o canal: não envia (fail closed) e o canal falha", async () => {
  const cenario = criarCenario();
  const original = cenario.fake.from.bind(cenario.fake);
  cenario.fake.from = (nome) => {
    const consulta = original(nome);
    const atualizar = consulta.update.bind(consulta);
    consulta.update = (patch) =>
      "enviada_email_em" in patch && patch.enviada_email_em !== null
        ? consultaComErro({ message: "banco fora" })
        : atualizar(patch);
    return consulta;
  };
  const envios = criarEnvios();

  assert.deepEqual(await entregar(cenario, envios), { email: "falhou", whatsapp: "enviado", copia: "enviado" });
  assert.deepEqual(
    envios.envios.emails.map((e) => e.to),
    ["profissional@example.com"],
  );
  assert.equal(cenario.recibo().enviada_email_em, null);
  assert.match(cenario.recibo().ultimo_erro, /^Falha na entrega \(e-mail: não foi possível reservar o envio/);
});

test("duas chamadas concorrentes enviam uma única vez por canal", async () => {
  const cenario = criarCenario();
  const envios = criarEnvios();
  const [a, b] = await Promise.all([entregar(cenario, envios), entregar(cenario, envios)]);

  assert.deepEqual(contadores(envios), { emails: 2, documentos: 1, textos: 0 });
  assert.deepEqual(
    envios.envios.emails.map((e) => e.to).sort(),
    ["pagador@example.com", "profissional@example.com"],
  );
  // Cada canal foi enviado por uma chamada só; a outra o encontrou reivindicado.
  for (const canal of ["email", "whatsapp", "copia"]) {
    assert.deepEqual([a[canal], b[canal]].sort(), ["enviado", "pulado"], canal);
  }
});

test("chamada concorrente durante uma falha: o canal liberado pode ser reenviado depois", async () => {
  const cenario = criarCenario();
  const envios = criarEnvios({ falhaEmail: (m) => m.to === "pagador@example.com" });
  await Promise.all([entregar(cenario, envios), entregar(cenario, envios)]);
  assert.equal(cenario.recibo().enviada_email_em, null);
  assert.ok(cenario.recibo().enviada_whatsapp_em);
  assert.ok(cenario.recibo().copia_profissional_em);
  // A chamada que deu certo nos outros canais não apaga a falha da outra.
  assert.equal(cenario.recibo().ultimo_erro, "Falha na entrega (e-mail: smtp caiu)");

  const normal = criarEnvios();
  assert.deepEqual(await entregar(cenario, normal), { email: "enviado", whatsapp: "pulado", copia: "pulado" });
  assert.deepEqual(
    normal.envios.emails.map((e) => e.to),
    ["pagador@example.com"],
  );
  assert.equal(cenario.recibo().ultimo_erro, null, "reenviado com sucesso: a falha é limpa");
});

test("ultimo_erro: erro de cancelamento é mantido quando a entrega dá certo", async () => {
  const cenario = criarCenario({ recibo: { ultimo_erro: ERRO_DE_CANCELAMENTO } });
  assert.deepEqual(await entregar(cenario), TODOS_ENVIADOS);
  assert.equal(cenario.recibo().ultimo_erro, ERRO_DE_CANCELAMENTO);
});

test("ultimo_erro: erro de cancelamento também não é sobrescrito por falha de entrega", async () => {
  const cenario = criarCenario({ recibo: { ultimo_erro: ERRO_DE_CANCELAMENTO } });
  const resultado = await entregar(cenario, criarEnvios({ falhaEmail: (m) => m.to === "pagador@example.com" }));
  assert.equal(resultado.email, "falhou");
  assert.equal(cenario.recibo().ultimo_erro, ERRO_DE_CANCELAMENTO);
  assert.equal(cenario.recibo().enviada_email_em, null, "o canal ainda é liberado para nova tentativa");
});

test("ultimo_erro: erro de cancelamento que chega durante o envio não é apagado", async () => {
  const cenario = criarCenario();
  const envios = criarEnvios({
    antesDoEmail: () => {
      cenario.recibo().ultimo_erro = ERRO_DE_CANCELAMENTO;
    },
  });
  assert.deepEqual(await entregar(cenario, envios), TODOS_ENVIADOS);
  assert.equal(cenario.recibo().ultimo_erro, ERRO_DE_CANCELAMENTO);
});

test("ultimo_erro: o texto de falha anterior é limpo quando tudo o que foi tentado dá certo", async () => {
  const cenario = criarCenario({
    recibo: { ultimo_erro: "Falha na entrega (e-mail: smtp caiu)", enviada_whatsapp_em: "2027-01-10T13:00:00Z" },
  });
  const resultado = await entregar(cenario);
  assert.deepEqual(resultado, { email: "enviado", whatsapp: "pulado", copia: "enviado" });
  assert.equal(cenario.recibo().ultimo_erro, null);
});

test("ultimo_erro: falha de uma chamada concorrente que deixou um canal pendente não é limpa", async () => {
  const cenario = criarCenario();
  // Enquanto esta chamada envia o WhatsApp, outra falhou no e-mail ao pagador: liberou o
  // canal e gravou o erro. Esta chamada deu certo no que tentou, mas o e-mail segue pendente.
  const envios = criarEnvios({
    duranteDocumento: () => {
      cenario.recibo().enviada_email_em = null;
      cenario.recibo().ultimo_erro = "Falha na entrega (e-mail: smtp caiu)";
    },
  });
  assert.deepEqual(await entregar(cenario, envios), TODOS_ENVIADOS);
  assert.equal(cenario.recibo().ultimo_erro, "Falha na entrega (e-mail: smtp caiu)");
});

test("ultimo_erro: falha nova substitui o texto de falha anterior", async () => {
  const cenario = criarCenario({ recibo: { ultimo_erro: "Falha na entrega (WhatsApp: antigo)" } });
  await entregar(cenario, criarEnvios({ falhaEmail: (m) => m.to === "pagador@example.com" }));
  assert.equal(cenario.recibo().ultimo_erro, "Falha na entrega (e-mail: smtp caiu)");
});

test("ultimo_erro: nada tentado não limpa nem grava nada", async () => {
  const cenario = criarCenario({
    recibo: {
      ultimo_erro: "Falha na entrega (e-mail: smtp caiu)",
      enviada_email_em: "2027-01-10T13:00:00Z",
      enviada_whatsapp_em: "2027-01-10T13:00:00Z",
      copia_profissional_em: "2027-01-10T13:00:00Z",
    },
  });
  assert.deepEqual(await entregar(cenario), TODOS_PULADOS);
  assert.equal(cenario.recibo().ultimo_erro, "Falha na entrega (e-mail: smtp caiu)");
  assert.deepEqual(cenario.fake.operacoes, []);
});

test("nunca lança: erro de banco na leitura do recibo vira 'adiado' (nunca 'pulado'), sem enviar nem reivindicar nada, e registra só o código", async () => {
  const log = criarLog();
  const envios = criarEnvios();
  const supabase = { from: () => consultaComErro({ code: "XX000", message: "valor-secreto-do-banco" }) };

  assert.deepEqual(await entregarRecibo(supabase, 7, { ...envios, log }), TODOS_ADIADOS);

  assert.deepEqual(contadores(envios), { emails: 0, documentos: 0, textos: 0 });
  assert.equal(log.linhas.length, 1);
  assert.match(log.linhas[0], /^\[receita-saude\/entrega\] recibo 7/);
  assert.match(log.linhas[0], /XX000/);
  assert.doesNotMatch(log.linhas[0], /valor-secreto-do-banco/, "a mensagem do banco pode trazer valores de colunas");
});

test("erro de banco na leitura do recibo não mexe em nada (nem updated_at): é seguro repetir", async () => {
  const cenario = criarCenario();
  const original = cenario.fake.from.bind(cenario.fake);
  cenario.fake.from = (nome) => (nome === "ReciboReceitaSaude" ? consultaComErro({ code: "XX000", message: "banco fora" }) : original(nome));
  const antes = structuredClone(cenario.recibo());

  assert.deepEqual(await entregar(cenario), TODOS_ADIADOS);

  assert.deepEqual(cenario.recibo(), antes);
  assert.deepEqual(cenario.fake.operacoes, []);
});

test("nunca lança: exceção inesperada vira falha dos três canais", async () => {
  const log = criarLog();
  const supabase = {
    from: () => {
      throw new Error("explodiu");
    },
  };
  assert.deepEqual(await entregarRecibo(supabase, 7, { ...criarEnvios(), log }), {
    email: "falhou",
    whatsapp: "falhou",
    copia: "falhou",
  });
});

test("erro na leitura do profissional ou do paciente vira 'adiado' (não consome tentativa), sem enviar nem reivindicar nada, e registra só o código (R28)", async () => {
  for (const tabela of ["Usuarios", "Paciente"]) {
    const cenario = criarCenario();
    const original = cenario.fake.from.bind(cenario.fake);
    cenario.fake.from = (nome) =>
      nome === tabela ? consultaComErro({ code: "XX000", message: "valor-secreto-do-banco" }) : original(nome);
    const envios = criarEnvios();
    const log = criarLog();
    const antes = structuredClone(cenario.recibo());

    assert.deepEqual(await entregar(cenario, envios, { log }), TODOS_ADIADOS, tabela);

    assert.deepEqual(contadores(envios), { emails: 0, documentos: 0, textos: 0 }, tabela);
    assert.deepEqual(cenario.fake.operacoes, [], tabela);
    assert.deepEqual(cenario.recibo(), antes, `${tabela}: nem ultimo_erro nem updated_at`);
    assert.equal(log.linhas.length, 1, tabela);
    assert.match(log.linhas[0], /^\[receita-saude\/entrega\] recibo 7/);
    assert.match(log.linhas[0], new RegExp(tabela));
    assert.match(log.linhas[0], /XX000/);
    assert.doesNotMatch(log.linhas[0], /valor-secreto-do-banco/, "a mensagem do banco pode trazer valores de colunas");
  }
});

// R28/F6: a devolução do canal só vale para quem ainda é o dono da reivindicação (o instante que ele
// mesmo gravou). Um processo atrasado não pode apagar a reivindicação de outro.
test("falha de envio de um processo atrasado não libera o canal que outro processo reivindicou depois (F6)", async () => {
  const cenario = criarCenario();
  const log = criarLog();
  const OUTRO_INSTANTE = "2027-01-10T12:30:00.000Z";
  const envios = criarEnvios({
    falhaEmail: (m) => m.to === "pagador@example.com",
    // Enquanto o envio deste processo "demora", outro processo libera e reivindica o canal de novo.
    antesDoEmail: (m) => {
      if (m.to === "pagador@example.com") cenario.recibo().enviada_email_em = OUTRO_INSTANTE;
    },
  });

  const resultado = await entregar(cenario, envios, { log });

  assert.equal(resultado.email, "falhou");
  assert.equal(cenario.recibo().enviada_email_em, OUTRO_INSTANTE, "a reivindicação do outro processo continua");
  assert.ok(log.linhas.some((l) => /não liberou a reivindicação de email/.test(l)), log.linhas.join(" | "));
});

test("falha de envio de quem ainda é o dono da reivindicação libera o canal normalmente (F6)", async () => {
  const cenario = criarCenario();
  const envios = criarEnvios({ falhaEmail: (m) => m.to === "pagador@example.com" });
  const log = criarLog();

  assert.equal((await entregar(cenario, envios, { log })).email, "falhou");

  assert.equal(cenario.recibo().enviada_email_em, null);
  assert.ok(!log.linhas.some((l) => /não liberou/.test(l)), log.linhas.join(" | "));
});

test("o log traz só o id do recibo: nunca PDF, e-mail nem telefone", async () => {
  const cenario = criarCenario();
  const log = criarLog();
  await entregarRecibo(cenario.fake, 7, {
    ...criarEnvios({ falhaEmail: () => true, falhaDocumento: true }),
    log,
  });
  assert.ok(log.linhas.length > 0);
  const tudo = log.linhas.join("\n");
  assert.match(tudo, /recibo 7/);
  assert.doesNotMatch(tudo, new RegExp(PDF));
  assert.doesNotMatch(tudo, /@example\.com/);
  assert.doesNotMatch(tudo, /99999/);
});

test("entregaDevidaAposCallback: só emissão aplicada com sucesso dispara a entrega", () => {
  const aplicada = { status: 200, resultado: "aplicado", reciboId: 7, acao: "issue", sucesso: true };
  assert.equal(entregaDevidaAposCallback(aplicada), true);

  assert.equal(entregaDevidaAposCallback({ ...aplicada, resultado: "duplicado" }), false);
  assert.equal(entregaDevidaAposCallback({ ...aplicada, resultado: "ignorado" }), false);
  assert.equal(entregaDevidaAposCallback({ ...aplicada, resultado: "falhou", status: 500 }), false);
  assert.equal(entregaDevidaAposCallback({ ...aplicada, acao: "cancel" }), false);
  assert.equal(entregaDevidaAposCallback({ ...aplicada, sucesso: false }), false);
  assert.equal(entregaDevidaAposCallback({ ...aplicada, sucesso: undefined }), false);
  assert.equal(entregaDevidaAposCallback({ ...aplicada, reciboId: undefined }), false);
  assert.equal(entregaDevidaAposCallback(null), false);
});
