import test from "node:test";
import assert from "node:assert/strict";
import { comMomento, maisRecente } from "./resposta-recente.js";

test("comMomento: devolve o que a ação devolveu e acrescenta o instante em que ela terminou", async () => {
  const chamadas = [];
  const acao = async (anterior, formData) => {
    chamadas.push([anterior, formData]);
    return { mensagem: "Emissor ativado." };
  };
  const formData = { dado: "qualquer" };

  const envolvida = comMomento(acao, () => 1234);
  const resposta = await envolvida({ antigo: true }, formData);

  assert.deepEqual(resposta, { mensagem: "Emissor ativado.", momento: 1234 });
  assert.deepEqual(chamadas, [[{ antigo: true }, formData]], "os argumentos passam intactos");
});

test("comMomento: o instante é lido quando a ação TERMINA, não quando é criada", async () => {
  let relogio = 100;
  const envolvida = comMomento(
    async () => {
      relogio = 250;
      return { error: "falhou" };
    },
    () => relogio,
  );
  assert.deepEqual(await envolvida({}, null), { error: "falhou", momento: 250 });
});

test("comMomento: ação sem retorno vira só o instante, sem lançar", async () => {
  assert.deepEqual(await comMomento(async () => undefined, () => 7)({}, null), { momento: 7 });
});

test("maisRecente: entre duas respostas vale a da ação que terminou por último", () => {
  const ativou = { mensagem: "Emissor ativado.", momento: 100 };
  const desativou = { mensagem: "Emissor desativado.", momento: 200 };

  assert.equal(maisRecente(ativou, desativou), desativou, "ativar e depois desativar");
  assert.equal(maisRecente(desativou, ativou), desativou, "a ordem dos argumentos não importa");

  const ativouDeNovo = { mensagem: "Emissor ativado.", momento: 300 };
  assert.equal(maisRecente(ativouDeNovo, desativou), ativouDeNovo, "desativar e ativar de novo");
});

test("maisRecente: só uma das ações respondeu; nenhuma respondeu", () => {
  const inicial = {};
  const ativou = { error: "Falta o termo.", momento: 5 };
  assert.equal(maisRecente(ativou, inicial), ativou);
  assert.equal(maisRecente(inicial, ativou), ativou);
  assert.equal(maisRecente(inicial, {}), inicial, "nada para mostrar: o primeiro, que não tem mensagem");
});

test("maisRecente: entrada ausente ou sem forma não lança", () => {
  const ativou = { mensagem: "ok", momento: 1 };
  assert.equal(maisRecente(undefined, ativou), ativou);
  assert.equal(maisRecente(null, null), null);
  assert.deepEqual(maisRecente(), undefined);
});
