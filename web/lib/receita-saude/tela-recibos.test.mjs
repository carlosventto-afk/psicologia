import test from "node:test";
import assert from "node:assert/strict";
import { ACOES } from "./acoes-recibo.js";
import {
  cancelamentoForaDoPrazo,
  dataBRDeDia,
  dataBRDeInstante,
  idDoReciboNaRota,
  linhasDosRecibos,
} from "./tela-recibos.js";

// Tudo fictício: nomes inventados, valores de teste, datas de 2027.
const base = (extra = {}) => ({
  id: 10,
  recebimento: 500,
  paciente: 7,
  pagador_nome: "Maria Exemplo",
  valor: 150,
  data_pagamento: "2027-01-10",
  ambiente: "producao",
  status: "emitido",
  erro_mensagem: null,
  erro_reenviavel: false,
  ultimo_erro: null,
  emitido_em: "2027-01-10T15:00:00Z",
  cancelado_em: null,
  motivo_cancelamento: null,
  ...extra,
});

const linhas = (recibos, extra = {}) => linhasDosRecibos(recibos, { ambienteAtual: "producao", hoje: "2027-01-12", ...extra });

test("recibo emitido: status, pagador, valor em reais, datas dd/mm/aaaa e as três ações", () => {
  const [l] = linhas([base()]);
  assert.equal(l.statusRotulo, "Emitido");
  assert.equal(l.statusTom, "ok");
  assert.equal(l.sandbox, false);
  assert.equal(l.pagador, "Maria Exemplo");
  assert.equal(l.valor, "R$ 150,00");
  assert.equal(l.dataPagamento, "10/01/2027");
  assert.equal(l.emitidoEm, "10/01/2027");
  assert.deepEqual(l.acoes, [ACOES.VER_PDF, ACOES.REENVIAR_ENTREGA, ACOES.CANCELAR]);
  assert.equal(l.erro, null);
});

test("status em andamento mostram a ajuda e nenhuma ação", () => {
  const [fila, processando] = linhas([base({ id: 2, status: "fila" }), base({ id: 3, status: "processando" })]);
  assert.equal(fila.statusRotulo, "Na fila");
  assert.match(fila.statusAjuda, /próxima varredura/);
  assert.equal(processando.statusRotulo, "Em processamento");
  assert.deepEqual([fila.acoes, processando.acoes], [[], []]);
});

test("recibo sandbox leva o selo (sandbox: true) e não oferece reenvio ao pagador", () => {
  const [l] = linhas([base({ ambiente: "sandbox" })], { ambienteAtual: "sandbox" });
  assert.equal(l.sandbox, true);
  assert.deepEqual(l.acoes, [ACOES.VER_PDF, ACOES.CANCELAR]);
  assert.equal(l.foraDoAmbiente, false);
});

test("recibo de outro ambiente da API fica marcado e sem cancelar", () => {
  const [l] = linhas([base()], { ambienteAtual: "sandbox" });
  assert.equal(l.foraDoAmbiente, true);
  assert.ok(!l.acoes.includes(ACOES.CANCELAR));
});

test("erro mostra o erro_mensagem e, se faltar, um texto padrão em português", () => {
  const [a, b] = linhas([
    base({ id: 4, status: "erro", erro_mensagem: "CPF do pagador não existe na Receita.", erro_reenviavel: false }),
    base({ id: 5, recebimento: 501, status: "erro", erro_mensagem: null, erro_reenviavel: true }),
  ]);
  assert.equal(a.statusTom, "erro");
  assert.equal(a.erro, "CPF do pagador não existe na Receita.");
  assert.deepEqual(a.acoes, [ACOES.EMITIR_DE_NOVO]);
  assert.equal(a.erroReenviavel, false);
  assert.match(b.erro, /Não foi possível emitir o recibo/);
  assert.deepEqual(b.acoes, [ACOES.REENVIAR_CORRIGIDO]);
  assert.equal(b.erroReenviavel, true);
});

test("o erro só aparece em recibo com erro; o aviso (último erro) só em recibo emitido", () => {
  const [emitido, cancelado] = linhas([
    base({ id: 6, erro_mensagem: "antigo", ultimo_erro: "Falha na entrega (e-mail)." }),
    base({ id: 7, status: "cancelado", erro_mensagem: "antigo", ultimo_erro: "x", motivo_cancelamento: "Valor errado" }),
  ]);
  assert.equal(emitido.erro, null);
  assert.equal(emitido.aviso, "Falha na entrega (e-mail).");
  assert.equal(cancelado.erro, null);
  assert.equal(cancelado.aviso, null);
  assert.equal(cancelado.motivoCancelamento, "Valor errado");
});

test("Emitir de novo some do recibo cancelado que já tem um recibo mais novo ocupando o mesmo pagamento", () => {
  const antigo = base({ id: 8, status: "cancelado", emitido_em: "2027-01-02T15:00:00Z" });
  const novo = base({ id: 9, status: "emitido" });
  const [lNovo, lAntigo] = linhas([novo, antigo]);
  assert.deepEqual(lAntigo.acoes, [ACOES.VER_PDF]);
  assert.equal(lAntigo.refeito, true);
  assert.equal(lNovo.refeito, false);

  // Se o novo também foi cancelado, o pagamento volta a poder ser refeito.
  const [lNovoCancelado, lAntigo2] = linhas([{ ...novo, status: "cancelado" }, antigo]);
  assert.equal(lAntigo2.refeito, false);
  assert.equal(lAntigo2.acoes.includes(ACOES.EMITIR_DE_NOVO), true);
  assert.equal(lNovoCancelado.acoes.includes(ACOES.EMITIR_DE_NOVO), true);
});

test("recibos de pagamentos diferentes (ou sem recebimento) não se confundem", () => {
  const a = base({ id: 20, status: "cancelado", recebimento: null });
  const b = base({ id: 21, status: "emitido", recebimento: null });
  const c = base({ id: 22, status: "emitido", recebimento: 999 });
  const resultado = linhas([c, b, a]);
  assert.equal(resultado[2].refeito, false);
  assert.ok(resultado[2].acoes.includes(ACOES.EMITIR_DE_NOVO));
});

test("prazo de cancelamento: dentro de 10 dias não avisa; passando de 10, avisa só no recibo emitido", () => {
  assert.equal(cancelamentoForaDoPrazo("2027-01-10T15:00:00Z", "2027-01-20"), false);
  assert.equal(cancelamentoForaDoPrazo("2027-01-10T15:00:00Z", "2027-01-21"), true);
  assert.equal(cancelamentoForaDoPrazo(null, "2027-01-21"), false);
  assert.equal(cancelamentoForaDoPrazo("não é data", "2027-01-21"), false);
  // 23h de 31/01 em Brasília ainda é dia 31 (em UTC já seria 1º de fevereiro).
  assert.equal(cancelamentoForaDoPrazo("2027-02-01T02:00:00Z", "2027-02-10"), false);
  assert.equal(cancelamentoForaDoPrazo("2027-02-01T02:00:00Z", "2027-02-11"), true);

  const [velho, cancelado] = linhas(
    [base({ id: 30, emitido_em: "2027-01-01T15:00:00Z" }), base({ id: 31, status: "cancelado", emitido_em: "2027-01-01T15:00:00Z" })],
    { hoje: "2027-01-30" },
  );
  assert.equal(velho.cancelamentoForaDoPrazo, true);
  assert.equal(cancelado.cancelamentoForaDoPrazo, false);
});

test("a linha da tela só leva o que a tela mostra: nada de PDF, CPF, e-mail, telefone ou chave", () => {
  const [l] = linhas([
    base({
      pdf_base64: "JVBERi0=",
      cpf_pagador: "52998224725",
      cpf_beneficiario: "11144477735",
      pagador_email: "maria@example.com",
      pagador_telefone: "(11) 99999-0000",
      chave: "ABC123",
    }),
  ]);
  const texto = JSON.stringify(l);
  assert.doesNotMatch(texto, /JVBERi0|52998224725|11144477735|example\.com|99999-0000|ABC123/);
  for (const proibido of ["pdf_base64", "cpf_pagador", "pagador_email", "pagador_telefone", "chave"]) {
    assert.equal(proibido in l, false);
  }
});

test("entrada vazia, sem pagador ou com valor nulo não lança", () => {
  assert.deepEqual(linhasDosRecibos(null, { hoje: "2027-01-12" }), []);
  const [l] = linhasDosRecibos([base({ pagador_nome: null, valor: null, data_pagamento: null, emitido_em: null })], {
    hoje: "2027-01-12",
  });
  assert.equal(l.pagador, "Pagador não informado");
  assert.equal(l.valor, "R$ 0,00");
  assert.equal(l.dataPagamento, null);
  assert.equal(l.emitidoEm, null);
  assert.deepEqual(l.acoes, [ACOES.VER_PDF, ACOES.REENVIAR_ENTREGA]);
});

test("datas: instante em Brasília e dia puro", () => {
  assert.equal(dataBRDeInstante("2027-02-01T02:50:00Z"), "31/01/2027");
  assert.equal(dataBRDeInstante(""), null);
  assert.equal(dataBRDeInstante("lixo"), null);
  assert.equal(dataBRDeDia("2027-01-10"), "10/01/2027");
  assert.equal(dataBRDeDia("2027-01-10T00:00:00Z"), "10/01/2027");
  assert.equal(dataBRDeDia(null), null);
  assert.equal(dataBRDeDia("10/01/2027"), null);
});

test("idDoReciboNaRota aceita só inteiro positivo em dígitos", () => {
  assert.equal(idDoReciboNaRota("1"), 1);
  assert.equal(idDoReciboNaRota("123456"), 123456);
  for (const ruim of ["0", "-1", "01", "1.5", "1e3", "0x10", " 1", "1 ", "abc", "", "1;2", "99999999999999999999", undefined, null, 5]) {
    assert.equal(idDoReciboNaRota(ruim), null, `deveria recusar ${String(ruim)}`);
  }
});
