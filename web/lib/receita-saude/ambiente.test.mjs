import test from "node:test";
import assert from "node:assert/strict";
import { criarFakeSupabase } from "./_fake-supabase.mjs";
import { ambienteDaApi, criarClienteDoAmbiente } from "./ambiente.js";

// Tudo fictício: hosts de exemplo, chave e tokens inventados.
const URL_SANDBOX = "https://sandbox.rebots.example/receita-saude/v2";
const URL_PRODUCAO = "https://api.rebots.example/receita-saude/v2";

function supabaseComTokens() {
  return criarFakeSupabase(
    {
      ReceitaSaudeToken: [
        { ambiente: "sandbox", token: "token-do-sandbox", obtido_em: null, renovando_ate: null },
        { ambiente: "producao", token: "token-da-producao", obtido_em: null, renovando_ate: null },
      ],
    },
    { unicas: { ReceitaSaudeToken: ["ambiente"] } }
  );
}

const EMISSAO = {
  issuerCode: "EMISSOR-TESTE-1",
  receiptId: 1,
  payer: "52998224725",
  beneficiary: "11144477735",
  amount: 100,
  date: "2027-01-05",
  description: "Sessão",
};

test("ambienteDaApi: host com sandbox. é sandbox; qualquer outro é produção", () => {
  assert.equal(ambienteDaApi(URL_SANDBOX), "sandbox");
  assert.equal(ambienteDaApi("https://SANDBOX.api.rebots.example/receita-saude/v2"), "sandbox");
  assert.equal(ambienteDaApi(URL_PRODUCAO), "producao");
  // só o host conta, não o caminho nem a query
  assert.equal(ambienteDaApi("https://api.rebots.example/sandbox.html/receita-saude/v2?x=sandbox."), "producao");
});

test("ambienteDaApi: URL ausente ou inválida lança erro em vez de cair em produção", () => {
  assert.throws(() => ambienteDaApi(undefined), /REBOTS_API_URL/);
  assert.throws(() => ambienteDaApi(""), /REBOTS_API_URL/);
  assert.throws(() => ambienteDaApi("não é uma url"), /REBOTS_API_URL/);
});

test("criarClienteDoAmbiente lê as três variáveis e usa o token do ambiente da URL (sandbox)", async () => {
  const supabase = supabaseComTokens();
  const chamadas = [];
  const fetchImpl = async (url, init) => {
    chamadas.push({ url: String(url), auth: init.headers.Authorization });
    return new Response(JSON.stringify({ message: "ok" }), { status: 200 });
  };
  const cliente = criarClienteDoAmbiente({
    env: { REBOTS_API_URL: URL_SANDBOX, REBOTS_IDENTIFICADOR: "ident-teste", REBOTS_MASTER_KEY: "chave-mestra-fake" },
    supabase,
    fetchImpl,
  });

  assert.equal((await cliente.emitir(EMISSAO)).ok, true);
  assert.deepEqual(chamadas, [{ url: `${URL_SANDBOX}/receipts`, auth: "Bearer token-do-sandbox" }]);
});

test("criarClienteDoAmbiente com URL de produção usa o token da linha de produção", async () => {
  const chamadas = [];
  const fetchImpl = async (url, init) => {
    chamadas.push(init.headers.Authorization);
    return new Response(JSON.stringify({ message: "ok" }), { status: 200 });
  };
  const cliente = criarClienteDoAmbiente({
    env: { REBOTS_API_URL: URL_PRODUCAO, REBOTS_IDENTIFICADOR: "ident-teste", REBOTS_MASTER_KEY: "chave-mestra-fake" },
    supabase: supabaseComTokens(),
    fetchImpl,
  });
  await cliente.emitir(EMISSAO);
  assert.deepEqual(chamadas, ["Bearer token-da-producao"]);
});

test("criarClienteDoAmbiente nomeia as variáveis que faltam, sem imprimir valores", () => {
  const supabase = supabaseComTokens();
  assert.throws(
    () => criarClienteDoAmbiente({ env: { REBOTS_API_URL: URL_SANDBOX, REBOTS_MASTER_KEY: "chave-mestra-fake" }, supabase }),
    (erro) => {
      assert.match(erro.message, /REBOTS_IDENTIFICADOR/);
      assert.doesNotMatch(erro.message, /chave-mestra-fake/);
      return true;
    }
  );
  assert.throws(() => criarClienteDoAmbiente({ env: {}, supabase }), /REBOTS_API_URL.*REBOTS_IDENTIFICADOR.*REBOTS_MASTER_KEY/);
  assert.throws(
    () => criarClienteDoAmbiente({ env: { REBOTS_API_URL: URL_SANDBOX, REBOTS_IDENTIFICADOR: "i", REBOTS_MASTER_KEY: "k" } }),
    /supabase/i
  );
});
