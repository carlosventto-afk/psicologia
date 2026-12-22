import test from "node:test";
import assert from "node:assert/strict";
import { criarFakeSupabase } from "./_fake-supabase.mjs";
import {
  MENSAGEM_PACIENTE_COM_RECIBOS,
  bloqueadoPorRecibosDaReceitaSaude,
  pacienteTemRecibosDaReceitaSaude,
} from "./paciente-com-recibos.js";

// Erros no formato que o PostgREST devolve para uma violação de chave estrangeira (dados fictícios).
const violacaoDosRecibos = {
  code: "23503",
  message:
    'update or delete on table "Paciente" violates foreign key constraint "ReciboReceitaSaude_paciente_fkey" on table "ReciboReceitaSaude"',
  details: 'Key (id)=(5) is still referenced from table "ReciboReceitaSaude".',
  hint: null,
};

test("violação da chave estrangeira dos recibos do Receita Saúde é reconhecida", () => {
  assert.equal(bloqueadoPorRecibosDaReceitaSaude(violacaoDosRecibos), true);
});

test("reconhece pela mensagem ou só pelos detalhes", () => {
  assert.equal(bloqueadoPorRecibosDaReceitaSaude({ code: "23503", message: 'violates foreign key constraint "ReciboReceitaSaude_paciente_fkey"' }), true);
  assert.equal(bloqueadoPorRecibosDaReceitaSaude({ code: "23503", message: "violates foreign key", details: 'referenced from table "ReciboReceitaSaude".' }), true);
});

test("outra chave estrangeira (outra tabela) não é reconhecida", () => {
  const outra = {
    code: "23503",
    message: 'update or delete on table "Paciente" violates foreign key constraint "Sessao_paciente_fkey" on table "Sessao"',
    details: 'Key (id)=(5) is still referenced from table "Sessao".',
  };
  assert.equal(bloqueadoPorRecibosDaReceitaSaude(outra), false);
});

test("outro código de erro, mesmo citando a tabela, não é reconhecido", () => {
  assert.equal(bloqueadoPorRecibosDaReceitaSaude({ ...violacaoDosRecibos, code: "42501" }), false);
  assert.equal(bloqueadoPorRecibosDaReceitaSaude({ ...violacaoDosRecibos, code: undefined }), false);
});

test("sem erro (ou formato inesperado) não é reconhecido e nunca lança", () => {
  for (const erro of [null, undefined, {}, "23503", 23503, { code: "23503" }]) {
    assert.equal(bloqueadoPorRecibosDaReceitaSaude(erro), false, String(JSON.stringify(erro)));
  }
});

test("a mensagem ao profissional explica o motivo, sem texto técnico do banco", () => {
  assert.equal(
    MENSAGEM_PACIENTE_COM_RECIBOS,
    "Este paciente tem recibos da Receita Saúde automática e não pode ser excluído (o histórico fiscal precisa ser mantido).",
  );
  assert.doesNotMatch(MENSAGEM_PACIENTE_COM_RECIBOS, /23503|foreign key|violates/i);
});

// R29: a conferência acontece ANTES de qualquer escrita da exclusão (que apaga os vínculos do
// responsável próprio antes do delete final do paciente); o erro 23503 acima fica de rede de
// segurança para a corrida.

const recibo = (id, paciente, status) => ({ id, paciente, status });

test("paciente com recibo em qualquer status é reconhecido (a chave estrangeira vale para todos)", async () => {
  for (const status of ["fila", "processando", "emitido", "erro", "cancelando", "cancelado"]) {
    const fake = criarFakeSupabase({ ReciboReceitaSaude: [recibo(1, 5, status)] });
    assert.equal(await pacienteTemRecibosDaReceitaSaude(fake, 5), true, status);
  }
});

test("só conta os recibos DO paciente (recibo de outro paciente não bloqueia) e lê sem escrever", async () => {
  const fake = criarFakeSupabase({ ReciboReceitaSaude: [recibo(1, 6, "emitido"), recibo(2, 7, "erro")] });
  assert.equal(await pacienteTemRecibosDaReceitaSaude(fake, 5), false);
  assert.equal(await pacienteTemRecibosDaReceitaSaude(criarFakeSupabase({ ReciboReceitaSaude: [] }), 5), false);
  assert.deepEqual(fake.operacoes, []);
});

test("aceita o id do paciente como número ou como texto numérico", async () => {
  const fake = criarFakeSupabase({ ReciboReceitaSaude: [recibo(1, 5, "emitido")] });
  assert.equal(await pacienteTemRecibosDaReceitaSaude(fake, 5), true);
  assert.equal(await pacienteTemRecibosDaReceitaSaude(fake, "5"), true);
});

test("erro de banco na conferência lança (a ação não pode apagar nada sem saber) e não vaza a mensagem do banco", async () => {
  const consulta = {
    select: () => consulta,
    eq: () => consulta,
    limit: () => consulta,
    then: (resolver, rejeitar) =>
      Promise.resolve({ data: null, error: { code: "XX000", message: "valor-secreto-do-banco" } }).then(resolver, rejeitar),
  };
  await assert.rejects(
    () => pacienteTemRecibosDaReceitaSaude({ from: () => consulta }, 5),
    (erro) => /XX000/.test(erro.message) && !/valor-secreto-do-banco/.test(erro.message),
  );
});
