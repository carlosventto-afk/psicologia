import test from "node:test";
import assert from "node:assert/strict";
import { MENSAGEM_PACIENTE_COM_RECIBOS, bloqueadoPorRecibosDaReceitaSaude } from "./paciente-com-recibos.js";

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
