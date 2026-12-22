import test from "node:test";
import assert from "node:assert/strict";
import { criarFakeSupabase } from "./_fake-supabase.mjs";
import { criarAcessoPermitido } from "./acesso.js";
import { OWNER, OUTRO_OWNER, emissorBase } from "./_cenario.mjs";

function banco(usuarios) {
  return criarFakeSupabase({ Usuarios: usuarios });
}

const acessoDe = (usuarios, log = { error() {} }) => criarAcessoPermitido(banco(usuarios), { log });

test("criarAcessoPermitido: plano com Carnê-Leão e emissor liberado têm acesso", async () => {
  for (const plano of ["gestao", "gestao_marketing"]) {
    const acesso = acessoDe([{ id_user: OWNER, plano }]);
    assert.equal(await acesso(OWNER, emissorBase({ liberado: true })), true, plano);
  }
});

test("criarAcessoPermitido: plano sem Carnê-Leão (grátis, marketing ou desconhecido) não tem acesso", async () => {
  for (const plano of ["gratis", "marketing", "inexistente", null]) {
    const acesso = acessoDe([{ id_user: OWNER, plano }]);
    assert.equal(await acesso(OWNER, emissorBase({ liberado: true })), false, String(plano));
  }
});

test("criarAcessoPermitido: sem liberação não tem acesso, mesmo com plano bom (e nem lê o plano)", async () => {
  const supabase = banco([{ id_user: OWNER, plano: "gestao" }]);
  let leituras = 0;
  const contando = {
    ...supabase,
    from(nome) {
      leituras += 1;
      return supabase.from(nome);
    },
  };
  const acesso = criarAcessoPermitido(contando, { log: { error() {} } });
  for (const liberado of [false, null, undefined, "true", 1]) {
    assert.equal(await acesso(OWNER, emissorBase({ liberado })), false, String(liberado));
  }
  assert.equal(await acesso(OWNER, null), false);
  assert.equal(leituras, 0);
});

test("criarAcessoPermitido: usa o plano do dono pedido, não de outro usuário", async () => {
  const acesso = acessoDe([
    { id_user: OWNER, plano: "gratis" },
    { id_user: OUTRO_OWNER, plano: "gestao" },
  ]);
  assert.equal(await acesso(OWNER, emissorBase()), false);
  assert.equal(await acesso(OUTRO_OWNER, emissorBase({ owner: OUTRO_OWNER })), true);
});

test("criarAcessoPermitido: profissional sem cadastro de usuário não tem acesso", async () => {
  assert.equal(await acessoDe([])(OWNER, emissorBase()), false);
});

test("criarAcessoPermitido: erro de banco ao ler o plano nega (falha fechada) e registra só o código", async () => {
  const erros = [];
  const supabase = {
    from() {
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        async maybeSingle() {
          return { data: null, error: { code: "XX000", message: "valor-secreto-do-banco" } };
        },
      };
    },
  };
  const acesso = criarAcessoPermitido(supabase, { log: { error: (m) => erros.push(m) } });

  assert.equal(await acesso(OWNER, emissorBase()), false);

  assert.equal(erros.length, 1);
  assert.match(erros[0], /\[receita-saude\/acesso\]/);
  assert.match(erros[0], /XX000/);
  assert.doesNotMatch(erros[0], /valor-secreto-do-banco/);
});
