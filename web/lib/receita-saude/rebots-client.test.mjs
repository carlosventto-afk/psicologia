import test from "node:test";
import assert from "node:assert/strict";
import { criarFakeSupabase } from "./_fake-supabase.mjs";
import { criarArmazemDeToken } from "./token-store.js";
import { criarClienteRebots } from "./rebots-client.js";

// Tudo fictício: host de exemplo, chave e tokens inventados, CPFs de teste com dígito válido.
const BASE = "https://sandbox.rebots.example/receita-saude/v2";
const IDENTIFICADOR = "ident-teste";
const CHAVE_MESTRA = "chave-mestra-fake";

const EMISSAO = {
  issuerCode: "EMISSOR-TESTE-1",
  receiptId: 42,
  payer: "52998224725",
  beneficiary: "11144477735",
  amount: 150.5,
  date: "2027-01-05",
  description: "Sessão de psicoterapia",
};

const ATIVACAO = {
  issuerCode: "EMISSOR-TESTE-1",
  cpf: "529.982.247-25",
  occupationCode: "255",
  registration: "06/123456",
};

const tick = () => new Promise((resolve) => setImmediate(resolve));

// Servidor de mentira: guarda cada chamada e responde pelo `tratar`.
function criarServidor(tratar) {
  const chamadas = [];
  const fetchImpl = async (url, init) => {
    const chamada = {
      rota: String(url).slice(BASE.length),
      url: String(url),
      metodo: init.method,
      headers: init.headers ?? {},
      signal: init.signal,
      corpoBruto: init.body,
      corpo: typeof init.body === "string" ? JSON.parse(init.body) : null,
    };
    chamadas.push(chamada);
    const r = await tratar(chamada);
    if (r instanceof Response) return r;
    return new Response(JSON.stringify(r.corpo ?? {}), {
      status: r.status ?? 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  const em = (rota) => chamadas.filter((c) => c.rota === rota);
  return { fetchImpl, chamadas, em, contagemAuthToken: () => em("/auth/token").length };
}

// Rebots de mentira: /auth/token emite `tokenNovo` e passa a rejeitar qualquer outro
// (um token novo revoga o anterior); as demais rotas exigem o token vigente.
function criarRebots({ tokenValido = null, tokenNovo = "token-novo", respostas = {}, latenciaAuth = false } = {}) {
  let vigente = tokenValido;
  return criarServidor(async (c) => {
    if (c.rota === "/auth/token") {
      if (latenciaAuth) await tick();
      vigente = tokenNovo;
      return { corpo: { access_token: tokenNovo, token_type: "Bearer", client_name: "Cliente de teste" } };
    }
    if (c.headers.Authorization !== `Bearer ${vigente}`) {
      return { status: 401, corpo: { error_code: "AUTH_ERROR_004", error_message: "Token revogado ou inválido" } };
    }
    return respostas[c.rota] ?? { corpo: { message: "ok" } };
  });
}

// Armazém simples em memória, com a mesma interface do de verdade.
function criarArmazemMemoria(token = null) {
  const estado = { token, reservado: false, gravacoes: [], liberacoes: 0 };
  return {
    estado,
    async ler() {
      return estado.token;
    },
    async tentarReservarRenovacao() {
      if (estado.reservado) return false;
      estado.reservado = true;
      return true;
    },
    async gravar(t) {
      estado.token = t;
      estado.reservado = false;
      estado.gravacoes.push(t);
    },
    async liberarReserva() {
      estado.reservado = false;
      estado.liberacoes += 1;
    },
    async aguardarOutraRenovacao(antigo, esperar) {
      for (let i = 0; i < 5; i += 1) {
        if (estado.token && estado.token !== antigo) return estado.token;
        await esperar(1);
      }
      return null;
    },
  };
}

function criarCliente({ armazem, servidor, esperar = async () => {}, baseUrl = BASE }) {
  return criarClienteRebots({
    baseUrl,
    identificador: IDENTIFICADOR,
    masterKey: CHAVE_MESTRA,
    armazem,
    fetchImpl: servidor.fetchImpl,
    esperar,
  });
}

function armazemReal(token = "token-antigo") {
  const supabase = criarFakeSupabase(
    { ReceitaSaudeToken: [{ ambiente: "sandbox", token, obtido_em: null, renovando_ate: null }] },
    { unicas: { ReceitaSaudeToken: ["ambiente"] } }
  );
  return { supabase, armazem: criarArmazemDeToken(supabase, "sandbox"), linha: () => supabase.tabelas.ReceitaSaudeToken[0] };
}

// ---------------------------------------------------------------------------
// Corpo e cabeçalhos

test("emitir manda Bearer, corpo com action issue, receipt_id numérico, data com hora zero e sem a chave test", async () => {
  const servidor = criarRebots({
    tokenValido: "token-bom",
    respostas: { "/receipts": { corpo: { receipt_id: 42, issuer_code: "EMISSOR-TESTE-1", success: true, message: "Recibo registrado" } } },
  });
  const cliente = criarCliente({ armazem: criarArmazemMemoria("token-bom"), servidor });

  const r = await cliente.emitir({ ...EMISSAO, payer: "529.982.247-25", beneficiary: "111.444.777-35" });

  assert.equal(r.ok, true);
  assert.deepEqual(r.dados, { receipt_id: 42, issuer_code: "EMISSOR-TESTE-1", success: true, message: "Recibo registrado" });
  assert.equal(servidor.chamadas.length, 1);
  const [c] = servidor.chamadas;
  assert.equal(c.url, `${BASE}/receipts`);
  assert.equal(c.metodo, "POST");
  assert.equal(c.headers.Authorization, "Bearer token-bom");
  assert.equal(c.headers["Content-Type"], "application/json");
  assert.deepEqual(c.corpo, {
    identificador: IDENTIFICADOR,
    action: "issue",
    issuer_code: "EMISSOR-TESTE-1",
    receipt_id: 42,
    payer: "52998224725",
    beneficiary: "11144477735",
    amount: 150.5,
    date: "2027-01-05T00:00:00",
    description: "Sessão de psicoterapia",
  });
  assert.equal(typeof c.corpo.receipt_id, "number");
  assert.equal("test" in c.corpo, false);
});

test("baseUrl com barra no fim não duplica a barra", async () => {
  const servidor = criarRebots({ tokenValido: "token-bom" });
  const cliente = criarCliente({ armazem: criarArmazemMemoria("token-bom"), servidor, baseUrl: `${BASE}/` });
  await cliente.emitir(EMISSAO);
  assert.equal(servidor.chamadas[0].url, `${BASE}/receipts`);
});

test("todo pedido leva um AbortSignal.timeout de 20 s", async (t) => {
  const original = AbortSignal.timeout.bind(AbortSignal);
  const prazos = [];
  t.mock.method(AbortSignal, "timeout", (ms) => {
    prazos.push(ms);
    return original(ms);
  });
  const servidor = criarRebots({ tokenValido: "token-bom" });
  const cliente = criarCliente({ armazem: criarArmazemMemoria("token-bom"), servidor });
  await cliente.emitir(EMISSAO);
  assert.deepEqual(prazos, [20000]);
  assert.ok(servidor.chamadas[0].signal instanceof AbortSignal);
});

test("os demais métodos mandam o corpo certo para a rota certa", async () => {
  const servidor = criarRebots({ tokenValido: "token-bom" });
  const cliente = criarCliente({ armazem: criarArmazemMemoria("token-bom"), servidor });

  assert.equal((await cliente.ativarEmissor(ATIVACAO)).ok, true);
  assert.equal((await cliente.desativarEmissor({ issuerCode: "EMISSOR-TESTE-1" })).ok, true);
  assert.equal((await cliente.cancelar({ issuerCode: "EMISSOR-TESTE-1", receiptId: 42, reason: "Erro de digitação" })).ok, true);
  assert.equal((await cliente.registrarCallback({ url: "https://app.example/api/receita-saude/callback", token: "segredo-do-callback" })).ok, true);

  const corpos = servidor.chamadas.map((c) => [c.rota, c.corpo]);
  assert.deepEqual(corpos, [
    ["/issuers", { identificador: IDENTIFICADOR, issuer_code: "EMISSOR-TESTE-1", cpf: "52998224725", action: "enable", occupation_code: 255, registration: "06/123456" }],
    ["/issuers", { identificador: IDENTIFICADOR, issuer_code: "EMISSOR-TESTE-1", action: "disable" }],
    ["/receipts", { identificador: IDENTIFICADOR, action: "cancel", issuer_code: "EMISSOR-TESTE-1", receipt_id: 42, reason: "Erro de digitação" }],
    ["/endpoint", { identificador: IDENTIFICADOR, url: "https://app.example/api/receita-saude/callback", token: "segredo-do-callback" }],
  ]);
  assert.equal(typeof servidor.chamadas[0].corpo.occupation_code, "number");
  for (const c of servidor.chamadas) assert.equal(c.headers.Authorization, "Bearer token-bom");
});

test("enviarCertificado manda multipart com identificador, certificate (.pfx) e password", async () => {
  const servidor = criarRebots({ tokenValido: "token-bom" });
  const cliente = criarCliente({ armazem: criarArmazemMemoria("token-bom"), servidor });
  const pfx = Buffer.from([0x30, 0x82, 0x01, 0x02, 0xff, 0x00, 0x7f]);

  const r = await cliente.enviarCertificado({ pfx, senha: "senha-fake" });

  assert.equal(r.ok, true);
  const [c] = servidor.chamadas;
  assert.equal(c.url, `${BASE}/client/certificate`);
  assert.ok(c.corpoBruto instanceof FormData);
  assert.equal(c.corpoBruto.get("identificador"), IDENTIFICADOR);
  assert.equal(c.corpoBruto.get("password"), "senha-fake");
  const arquivo = c.corpoBruto.get("certificate");
  assert.match(arquivo.name, /\.pfx$/);
  assert.deepEqual(Buffer.from(await arquivo.arrayBuffer()), pfx);
  assert.equal(c.headers.Authorization, "Bearer token-bom");
  assert.equal("Content-Type" in c.headers, false, "o fetch define o Content-Type com o boundary");
});

test("o certificado é reenviado inteiro depois de renovar o token", async () => {
  const servidor = criarRebots({ tokenValido: null });
  const cliente = criarCliente({ armazem: criarArmazemMemoria("token-antigo"), servidor });
  const pfx = Buffer.from("conteudo-pfx-fake");

  const r = await cliente.enviarCertificado({ pfx, senha: "senha-fake" });

  assert.equal(r.ok, true);
  const envios = servidor.em("/client/certificate");
  assert.equal(envios.length, 2);
  for (const e of envios) {
    assert.equal(e.corpoBruto.get("identificador"), IDENTIFICADOR);
    assert.equal(Buffer.from(await e.corpoBruto.get("certificate").arrayBuffer()).toString(), "conteudo-pfx-fake");
  }
});

test("resetarSandbox manda DELETE em /sandbox/reset com Bearer e só o identificador", async () => {
  const servidor = criarRebots({ tokenValido: "token-bom" });
  const cliente = criarCliente({ armazem: criarArmazemMemoria("token-bom"), servidor });

  const r = await cliente.resetarSandbox();

  assert.equal(r.ok, true);
  assert.equal(servidor.chamadas.length, 1);
  const [c] = servidor.chamadas;
  assert.equal(c.url, `${BASE}/sandbox/reset`);
  assert.equal(c.metodo, "DELETE");
  assert.equal(c.headers.Authorization, "Bearer token-bom");
  assert.deepEqual(c.corpo, { identificador: IDENTIFICADOR });
});

test("resetarSandbox renova o token no 401 e repete o DELETE (o método não volta a POST)", async () => {
  const servidor = criarRebots({ tokenValido: null });
  const cliente = criarCliente({ armazem: criarArmazemMemoria("token-antigo"), servidor });

  const r = await cliente.resetarSandbox();

  assert.equal(r.ok, true);
  assert.equal(servidor.contagemAuthToken(), 1);
  const resets = servidor.em("/sandbox/reset");
  assert.deepEqual(resets.map((c) => c.metodo), ["DELETE", "DELETE"]);
  assert.equal(servidor.em("/auth/token")[0].metodo, "POST");
});

test("resetarSandbox recusa a API de produção (ou URL inválida) sem chamar a rede", async () => {
  for (const baseUrl of ["https://api.rebots.example/receita-saude/v2", "isto-nao-e-url"]) {
    const servidor = criarRebots({ tokenValido: "token-bom" });
    const cliente = criarCliente({ armazem: criarArmazemMemoria("token-bom"), servidor, baseUrl });
    const r = await cliente.resetarSandbox();
    assert.deepEqual([r.ok, r.tipo, r.status], [false, "validacao", 0]);
    assert.equal(servidor.chamadas.length, 0);
  }
});

test("argumentos que a Rebots recusaria viram validacao local, sem chamar a rede", async () => {
  const servidor = criarRebots({ tokenValido: "token-bom" });
  const cliente = criarCliente({ armazem: criarArmazemMemoria("token-bom"), servidor });

  for (const mudanca of [{ receiptId: 4.5 }, { receiptId: "abc" }, { amount: Number.NaN }, { date: "05/01/2027" }, { date: "2027-01-05T10:00:00" }]) {
    const r = await cliente.emitir({ ...EMISSAO, ...mudanca });
    assert.equal(r.ok, false);
    assert.equal(r.tipo, "validacao");
  }
  assert.equal(servidor.chamadas.length, 0);

  // receipt_id vindo como texto numérico (bigint serializado) é aceito e vai como número.
  assert.equal((await cliente.emitir({ ...EMISSAO, receiptId: "42" })).ok, true);
  assert.equal(servidor.chamadas[0].corpo.receipt_id, 42);
});

// ---------------------------------------------------------------------------
// Token: obtenção, renovação, concorrência

test("sem token guardado, autentica com identificador e master_key, guarda e usa o token novo", async () => {
  const armazem = criarArmazemMemoria(null);
  const servidor = criarRebots();
  const cliente = criarCliente({ armazem, servidor });

  const r = await cliente.emitir(EMISSAO);

  assert.equal(r.ok, true);
  assert.deepEqual(servidor.chamadas.map((c) => c.rota), ["/auth/token", "/receipts"]);
  assert.deepEqual(servidor.chamadas[0].corpo, { identificador: IDENTIFICADOR, master_key: CHAVE_MESTRA });
  assert.equal("Authorization" in servidor.chamadas[0].headers, false);
  assert.equal(servidor.chamadas[1].headers.Authorization, "Bearer token-novo");
  assert.deepEqual(armazem.estado.gravacoes, ["token-novo"]);
});

test("401 na primeira resposta: renova uma vez em /auth/token, repete a chamada e guarda o token novo", async () => {
  const armazem = criarArmazemMemoria("token-antigo");
  const servidor = criarRebots({ tokenValido: null });
  const cliente = criarCliente({ armazem, servidor });

  const r = await cliente.emitir(EMISSAO);

  assert.equal(r.ok, true);
  assert.deepEqual(servidor.chamadas.map((c) => c.rota), ["/receipts", "/auth/token", "/receipts"]);
  assert.equal(servidor.chamadas[0].headers.Authorization, "Bearer token-antigo");
  assert.deepEqual(servidor.chamadas[1].corpo, { identificador: IDENTIFICADOR, master_key: CHAVE_MESTRA });
  assert.equal(servidor.chamadas[2].headers.Authorization, "Bearer token-novo");
  assert.equal(armazem.estado.token, "token-novo");
  assert.equal(armazem.estado.reservado, false);
});

test("Review Focus 4: duas chamadas simultâneas com 401 geram uma só chamada a /auth/token", async () => {
  const { armazem, linha } = armazemReal("token-antigo");
  const servidor = criarRebots({ tokenValido: null, latenciaAuth: true });
  const cliente = criarCliente({ armazem, servidor, esperar: tick });

  const [a, b] = await Promise.all([cliente.emitir(EMISSAO), cliente.emitir({ ...EMISSAO, receiptId: 43 })]);

  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  assert.equal(servidor.contagemAuthToken(), 1);
  const receipts = servidor.em("/receipts");
  assert.equal(receipts.length, 4, "duas tentativas com o token velho e duas com o novo");
  assert.equal(receipts.filter((c) => c.headers.Authorization === "Bearer token-antigo").length, 2);
  assert.equal(receipts.filter((c) => c.headers.Authorization === "Bearer token-novo").length, 2);
  assert.equal(linha().token, "token-novo");
  assert.equal(linha().renovando_ate, null);
});

test("cinco chamadas simultâneas, uma única renovação", async () => {
  const { armazem } = armazemReal("token-antigo");
  const servidor = criarRebots({ tokenValido: null, latenciaAuth: true });
  const cliente = criarCliente({ armazem, servidor, esperar: tick });

  const resultados = await Promise.all([1, 2, 3, 4, 5].map((n) => cliente.emitir({ ...EMISSAO, receiptId: n })));

  assert.ok(resultados.every((r) => r.ok));
  assert.equal(servidor.contagemAuthToken(), 1);
});

test("sem nenhum token guardado, chamadas simultâneas também geram uma só autenticação", async () => {
  const { armazem } = armazemReal(null);
  const servidor = criarRebots({ tokenValido: null, latenciaAuth: true });
  const cliente = criarCliente({ armazem, servidor, esperar: tick });

  const resultados = await Promise.all([cliente.emitir(EMISSAO), cliente.emitir({ ...EMISSAO, receiptId: 43 })]);

  assert.ok(resultados.every((r) => r.ok));
  assert.equal(servidor.contagemAuthToken(), 1);
});

test("se outra instância renovou entre a leitura e a reserva, usa o token dela e não chama /auth/token", async () => {
  const { armazem: real, linha } = armazemReal("token-antigo");
  const armazem = {
    ...real,
    async tentarReservarRenovacao(segundos) {
      linha().token = "token-da-outra-instancia"; // a outra instância termina bem aqui
      return real.tentarReservarRenovacao(segundos);
    },
  };
  const servidor = criarRebots({ tokenValido: "token-da-outra-instancia" });
  const cliente = criarCliente({ armazem, servidor });

  const r = await cliente.emitir(EMISSAO);

  assert.equal(r.ok, true);
  assert.equal(servidor.contagemAuthToken(), 0);
  assert.equal(servidor.chamadas.at(-1).headers.Authorization, "Bearer token-da-outra-instancia");
  assert.equal(linha().renovando_ate, null, "a reserva ganha à toa foi solta");
});

// A reserva venceu durante o /auth/token e outra instância a tomou: o cliente não pode
// gravar por cima nem soltar a reserva do novo dono.
function armazemQueTeraAReservaTomada({ tokenDoNovoDono }) {
  const { armazem: real, linha } = armazemReal("token-antigo");
  const reservaDoNovoDono = "2999-01-01T00:00:00.000Z";
  const armazem = {
    ...real,
    async gravar(token) {
      linha().renovando_ate = reservaDoNovoDono; // o outro tomou a reserva vencida
      if (tokenDoNovoDono) linha().token = tokenDoNovoDono;
      return real.gravar(token);
    },
  };
  return { armazem, linha, reservaDoNovoDono };
}

test("reserva tomada por outro durante o /auth/token: usa o token que o novo dono gravou, sem sobrescrevê-lo", async () => {
  const { armazem, linha, reservaDoNovoDono } = armazemQueTeraAReservaTomada({ tokenDoNovoDono: "token-do-novo-dono" });
  const servidor = criarServidor(async (c) => {
    if (c.rota === "/auth/token") return { corpo: { access_token: "token-meu", token_type: "Bearer", client_name: "x" } };
    if (c.headers.Authorization !== "Bearer token-do-novo-dono") return { status: 401, corpo: { error_code: "AUTH_ERROR_004" } };
    return { corpo: { message: "ok" } };
  });
  const cliente = criarCliente({ armazem, servidor });

  const r = await cliente.emitir(EMISSAO);

  assert.equal(r.ok, true);
  assert.equal(servidor.em("/receipts").at(-1).headers.Authorization, "Bearer token-do-novo-dono");
  assert.equal(linha().token, "token-do-novo-dono", "o token do novo dono não foi sobrescrito");
  assert.equal(linha().renovando_ate, reservaDoNovoDono, "a reserva do novo dono não foi solta");
});

test("reserva tomada por outro e o token guardado ainda é o recusado: usa o token recém-obtido, sem gravá-lo", async () => {
  const { armazem, linha, reservaDoNovoDono } = armazemQueTeraAReservaTomada({ tokenDoNovoDono: null });
  const servidor = criarServidor(async (c) => {
    if (c.rota === "/auth/token") return { corpo: { access_token: "token-meu", token_type: "Bearer", client_name: "x" } };
    if (c.headers.Authorization !== "Bearer token-meu") return { status: 401, corpo: { error_code: "AUTH_ERROR_004" } };
    return { corpo: { message: "ok" } };
  });
  const cliente = criarCliente({ armazem, servidor });

  const r = await cliente.emitir(EMISSAO);

  assert.equal(r.ok, true);
  assert.equal(servidor.em("/receipts").at(-1).headers.Authorization, "Bearer token-meu");
  assert.equal(linha().token, "token-antigo", "não grava por cima enquanto a reserva é de outro");
  assert.equal(linha().renovando_ate, reservaDoNovoDono);
});

test("401 de novo depois de renovar: auth, sem laço", async () => {
  const armazem = criarArmazemMemoria("token-antigo");
  const servidor = criarServidor(async (c) => {
    if (c.rota === "/auth/token") return { corpo: { access_token: "token-novo", token_type: "Bearer", client_name: "x" } };
    return { status: 401, corpo: { error_code: "AUTH_ERROR_005", error_message: "Token inválido" } };
  });
  const cliente = criarCliente({ armazem, servidor });

  const r = await cliente.emitir(EMISSAO);

  assert.equal(r.ok, false);
  assert.equal(r.tipo, "auth");
  assert.equal(r.status, 401);
  assert.equal(r.codigo, "AUTH_ERROR_005");
  assert.equal(servidor.contagemAuthToken(), 1);
  assert.equal(servidor.em("/receipts").length, 2);
});

test("token que acabou de ser obtido e é recusado não dispara uma segunda renovação", async () => {
  const armazem = criarArmazemMemoria(null);
  const servidor = criarServidor(async (c) => {
    if (c.rota === "/auth/token") return { corpo: { access_token: "token-novo", token_type: "Bearer", client_name: "x" } };
    return { status: 401, corpo: { error_code: "AUTH_ERROR_004", error_message: "Token revogado" } };
  });
  const cliente = criarCliente({ armazem, servidor });

  const r = await cliente.emitir(EMISSAO);

  assert.deepEqual([r.ok, r.tipo], [false, "auth"]);
  assert.equal(servidor.contagemAuthToken(), 1);
  assert.equal(servidor.em("/receipts").length, 1);
});

test("/auth/token recusa as credenciais: auth, a chamada original não é repetida e a reserva é solta", async () => {
  const armazem = criarArmazemMemoria("token-antigo");
  const servidor = criarServidor(async (c) => {
    if (c.rota === "/auth/token") return { status: 401, corpo: { error_code: "AUTH_ERROR_001", error_message: "Credenciais inválidas" } };
    return { status: 401, corpo: { error_code: "AUTH_ERROR_004", error_message: "Token revogado" } };
  });
  const cliente = criarCliente({ armazem, servidor });

  const r = await cliente.emitir(EMISSAO);

  assert.equal(r.ok, false);
  assert.equal(r.tipo, "auth");
  assert.equal(r.codigo, "AUTH_ERROR_001");
  assert.equal(servidor.em("/receipts").length, 1);
  assert.equal(armazem.estado.reservado, false);
  assert.equal(armazem.estado.liberacoes, 1);
  assert.deepEqual(armazem.estado.gravacoes, []);
});

test("/auth/token fora do ar (5xx ou rede): temporario, e a reserva é solta", async () => {
  for (const falha of [
    async () => ({ status: 503, corpo: { error_message: "indisponível" } }),
    async () => {
      throw new TypeError("fetch failed");
    },
  ]) {
    const armazem = criarArmazemMemoria("token-antigo");
    const servidor = criarServidor(async (c) => {
      if (c.rota === "/auth/token") return falha();
      return { status: 401, corpo: { error_code: "AUTH_ERROR_004", error_message: "Token revogado" } };
    });
    const r = await criarCliente({ armazem, servidor }).emitir(EMISSAO);
    assert.deepEqual([r.ok, r.tipo], [false, "temporario"]);
    assert.equal(armazem.estado.reservado, false);
  }
});

test("/auth/token sem access_token na resposta: temporario, nada é gravado", async () => {
  const armazem = criarArmazemMemoria(null);
  const servidor = criarServidor(async () => ({ corpo: { message: "ok mas sem token" } }));
  const r = await criarCliente({ armazem, servidor }).emitir(EMISSAO);
  assert.deepEqual([r.ok, r.tipo], [false, "temporario"]);
  assert.deepEqual(armazem.estado.gravacoes, []);
});

test("quem perde a reserva e não vê o token mudar recebe auth, sem chamar /auth/token", async () => {
  const armazem = criarArmazemMemoria("token-antigo");
  armazem.estado.reservado = true; // outra instância está renovando e nunca termina
  const servidor = criarRebots({ tokenValido: null });
  const cliente = criarCliente({ armazem, servidor });

  const r = await cliente.emitir(EMISSAO);

  assert.deepEqual([r.ok, r.tipo], [false, "auth"]);
  assert.equal(servidor.contagemAuthToken(), 0);
  assert.equal(servidor.em("/receipts").length, 1);
});

// ---------------------------------------------------------------------------
// Mapeamento de erros

test("mapeia o status HTTP para o tipo de erro e devolve código e mensagem da Rebots", async () => {
  const casos = [
    [400, "validacao", "RECEIPT_ERROR_013"],
    [422, "inexistente", "RECEIPT_ERROR_021"],
    [403, "proibido", "ISSUERS_ERROR_007"],
    [409, "conflito", "RECEIPT_ERROR_023"],
    [500, "temporario", "INTERNAL_ERROR"],
    [503, "temporario", "INTERNAL_ERROR"],
    [429, "temporario", "RATE_ERROR"],
    [404, "validacao", "ROUTE_ERROR"],
  ];
  for (const [status, tipo, codigo] of casos) {
    const servidor = criarRebots({
      tokenValido: "token-bom",
      respostas: { "/receipts": { status, corpo: { error_code: codigo, error_message: `mensagem ${status}` } } },
    });
    const r = await criarCliente({ armazem: criarArmazemMemoria("token-bom"), servidor }).emitir(EMISSAO);
    assert.deepEqual(r, { ok: false, tipo, status, codigo, mensagem: `mensagem ${status}` }, `status ${status}`);
  }
});

test("409 com RECEIPT_ERROR_023 é conflito (recibo duplicado)", async () => {
  const servidor = criarRebots({
    tokenValido: "token-bom",
    respostas: { "/receipts": { status: 409, corpo: { error_code: "RECEIPT_ERROR_023", error_message: "receipt_id já utilizado" } } },
  });
  const r = await criarCliente({ armazem: criarArmazemMemoria("token-bom"), servidor }).emitir(EMISSAO);
  assert.equal(r.ok, false);
  assert.equal(r.tipo, "conflito");
  assert.equal(r.codigo, "RECEIPT_ERROR_023");
  assert.equal(r.status, 409);
});

test("resposta de erro sem JSON (HTML de proxy) vira temporario sem código", async () => {
  const servidor = criarRebots({
    tokenValido: "token-bom",
    respostas: { "/receipts": new Response("<html>Bad Gateway</html>", { status: 502 }) },
  });
  const r = await criarCliente({ armazem: criarArmazemMemoria("token-bom"), servidor }).emitir(EMISSAO);
  assert.equal(r.ok, false);
  assert.equal(r.tipo, "temporario");
  assert.equal(r.status, 502);
  assert.equal(r.codigo, null);
  assert.equal(typeof r.mensagem, "string");
});

test("exceção de rede e timeout viram temporario com status 0", async () => {
  const excecoes = [
    new TypeError("fetch failed"),
    new DOMException("The operation was aborted due to timeout", "TimeoutError"),
  ];
  for (const excecao of excecoes) {
    const servidor = criarServidor(async () => {
      throw excecao;
    });
    const r = await criarCliente({ armazem: criarArmazemMemoria("token-bom"), servidor }).emitir(EMISSAO);
    assert.deepEqual([r.ok, r.tipo, r.status, r.codigo], [false, "temporario", 0, null]);
    assert.equal(typeof r.mensagem, "string");
  }
});

test("nenhum método lança, nem com erro 500, nem com a rede caída, nem com o armazém quebrado", async () => {
  const chamadas = (c) => [
    () => c.ativarEmissor(ATIVACAO),
    () => c.desativarEmissor({ issuerCode: "EMISSOR-TESTE-1" }),
    () => c.emitir(EMISSAO),
    () => c.cancelar({ issuerCode: "EMISSOR-TESTE-1", receiptId: 42, reason: "teste" }),
    () => c.registrarCallback({ url: "https://app.example/cb", token: "t" }),
    () => c.enviarCertificado({ pfx: Buffer.from("x"), senha: "s" }),
    () => c.resetarSandbox(),
  ];
  const cenarios = [
    { servidor: criarServidor(async () => ({ status: 500, corpo: { error_code: "X", error_message: "falha" } })), armazem: criarArmazemMemoria("token-bom") },
    {
      servidor: criarServidor(async () => {
        throw new Error("rede caiu");
      }),
      armazem: criarArmazemMemoria("token-bom"),
    },
    {
      servidor: criarRebots({ tokenValido: "token-bom" }),
      armazem: {
        ...criarArmazemMemoria("token-bom"),
        async ler() {
          throw new Error("banco fora do ar");
        },
      },
    },
  ];
  for (const { servidor, armazem } of cenarios) {
    const cliente = criarCliente({ armazem, servidor });
    for (const chamar of chamadas(cliente)) {
      const r = await chamar();
      assert.equal(r.ok, false);
      assert.equal(r.tipo, "temporario");
    }
  }
});

// ---------------------------------------------------------------------------
// Segredos

test("chave mestra e token nunca aparecem nas mensagens devolvidas", async () => {
  const servidor = criarRebots({
    tokenValido: "token-secreto-123",
    respostas: {
      "/receipts": {
        status: 403,
        corpo: { error_code: "X", error_message: `negado para Bearer token-secreto-123 com ${CHAVE_MESTRA}` },
      },
    },
  });
  const r = await criarCliente({ armazem: criarArmazemMemoria("token-secreto-123"), servidor }).emitir(EMISSAO);
  assert.equal(r.tipo, "proibido");
  assert.doesNotMatch(JSON.stringify(r), /token-secreto-123/);
  assert.doesNotMatch(JSON.stringify(r), new RegExp(CHAVE_MESTRA));

  const comRedeCaida = criarServidor(async () => {
    throw new Error(`falha enviando Bearer token-secreto-123 / ${CHAVE_MESTRA}`);
  });
  const r2 = await criarCliente({ armazem: criarArmazemMemoria("token-secreto-123"), servidor: comRedeCaida }).emitir(EMISSAO);
  assert.equal(r2.tipo, "temporario");
  assert.doesNotMatch(JSON.stringify(r2), /token-secreto-123/);
  assert.doesNotMatch(JSON.stringify(r2), new RegExp(CHAVE_MESTRA));
});

test("a master_key só é enviada em /auth/token e o cliente não escreve nada no console", async (t) => {
  const saida = [];
  for (const nivel of ["log", "info", "warn", "error", "debug"]) {
    t.mock.method(console, nivel, (...args) => saida.push(args.join(" ")));
  }
  const servidor = criarRebots({ tokenValido: null });
  await criarCliente({ armazem: criarArmazemMemoria("token-antigo"), servidor }).emitir(EMISSAO);

  const comChave = servidor.chamadas.filter((c) => JSON.stringify(c.corpo).includes(CHAVE_MESTRA));
  assert.deepEqual(comChave.map((c) => c.rota), ["/auth/token"]);
  assert.deepEqual(saida, []);
});
