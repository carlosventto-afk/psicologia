import test from "node:test";
import assert from "node:assert/strict";
import {
  cpfComDigitosValidos,
  montarDescricao,
  normalizarRegistroCrp,
  validarRecibo,
} from "./validacao.js";

// CPFs fictícios com dígitos verificadores corretos (o repositório é público).
const CPF_A = "11144477735";
const CPF_B = "52998224725";

// ---------------------------------------------------------------- CPF

test("cpfComDigitosValidos aceita CPFs com dígitos verificadores corretos", () => {
  assert.equal(cpfComDigitosValidos(CPF_A), true);
  assert.equal(cpfComDigitosValidos(CPF_B), true);
});
test("cpfComDigitosValidos recusa dígito verificador errado", () => {
  assert.equal(cpfComDigitosValidos("11144477736"), false); // 2º dígito
  assert.equal(cpfComDigitosValidos("11144477745"), false); // 1º dígito
  assert.equal(cpfComDigitosValidos("12345678900"), false);
});
test("cpfComDigitosValidos recusa dígitos todos iguais", () => {
  assert.equal(cpfComDigitosValidos("11111111111"), false);
  assert.equal(cpfComDigitosValidos("00000000000"), false);
});
test("cpfComDigitosValidos recusa tamanho errado e valores vazios", () => {
  assert.equal(cpfComDigitosValidos("1114447773"), false); // 10 dígitos
  assert.equal(cpfComDigitosValidos("111444777350"), false); // 12 dígitos
  assert.equal(cpfComDigitosValidos(""), false);
  assert.equal(cpfComDigitosValidos(null), false);
  assert.equal(cpfComDigitosValidos(undefined), false);
});
test("cpfComDigitosValidos aceita entrada formatada com pontos e traço", () => {
  assert.equal(cpfComDigitosValidos("111.444.777-35"), true);
  assert.equal(cpfComDigitosValidos("529.982.247-25"), true);
  assert.equal(cpfComDigitosValidos("111.444.777-36"), false);
});

// ---------------------------------------------------------------- CRP

test("normalizarRegistroCrp aceita as variações comuns e devolve CRP-UU/NNNNN", () => {
  assert.equal(normalizarRegistroCrp("crp 06/12345"), "CRP-06/12345");
  assert.equal(normalizarRegistroCrp("06/12345"), "CRP-06/12345");
  assert.equal(normalizarRegistroCrp("CRP-06/12345"), "CRP-06/12345");
  assert.equal(normalizarRegistroCrp("CRP 6/12345"), "CRP-06/12345");
});
test("normalizarRegistroCrp tolera espaços nas pontas e em volta da barra", () => {
  assert.equal(normalizarRegistroCrp("  CRP 06 / 12345  "), "CRP-06/12345");
});
test("normalizarRegistroCrp devolve null para o que não é registro", () => {
  assert.equal(normalizarRegistroCrp("123"), null);
  assert.equal(normalizarRegistroCrp(""), null);
  assert.equal(normalizarRegistroCrp("CRP"), null);
  assert.equal(normalizarRegistroCrp("00/12345"), null); // região inexistente
  assert.equal(normalizarRegistroCrp("06/12"), null); // número curto demais
  assert.equal(normalizarRegistroCrp("06/1234567"), null); // número longo demais
  assert.equal(normalizarRegistroCrp("CRP 06/12345 SP"), null);
  assert.equal(normalizarRegistroCrp(null), null);
  assert.equal(normalizarRegistroCrp(undefined), null);
  assert.equal(normalizarRegistroCrp(612345), null);
});

// ---------------------------------------------------------------- Descrição

function datasConsecutivas(inicio, quantidade) {
  const [a, m, d] = inicio.split("-").map(Number);
  return Array.from({ length: quantidade }, (_, i) =>
    new Date(Date.UTC(a, m - 1, d + i)).toISOString().slice(0, 10),
  );
}

test("montarDescricao: uma data resulta em atendimento singular", () => {
  assert.equal(montarDescricao(["2027-01-05"]), "Atendimento psicologico");
});
test("montarDescricao: várias datas saem ordenadas e sem repetição", () => {
  assert.equal(
    montarDescricao(["2027-01-12", "2027-01-05", "2027-01-05"]),
    "Atendimentos psicologicos realizados em: 05/01/2027, 12/01/2027",
  );
});
test("montarDescricao: a mesma data repetida conta como uma só sessão", () => {
  assert.equal(montarDescricao(["2027-01-05", "2027-01-05"]), "Atendimento psicologico");
});
test("montarDescricao: sem datas devolve a forma singular, sem lançar erro", () => {
  assert.equal(montarDescricao([]), "Atendimento psicologico");
});
test("montarDescricao: não altera o array recebido", () => {
  const entrada = ["2027-01-12", "2027-01-05"];
  montarDescricao(entrada);
  assert.deepEqual(entrada, ["2027-01-12", "2027-01-05"]);
});
test("montarDescricao: 40 datas distintas caem para o resumo com contagem, até 255 caracteres", () => {
  const datas = datasConsecutivas("2027-01-01", 40);
  const d = montarDescricao(datas);
  assert.ok(d.startsWith("Atendimentos psicologicos realizados de "), d);
  assert.ok(d.endsWith("(40 sessoes)"), d);
  assert.ok(d.length <= 255, `tamanho ${d.length}`);
  assert.equal(
    d,
    "Atendimentos psicologicos realizados de 01/01/2027 a 09/02/2027 (40 sessoes)",
  );
});
test("montarDescricao: o resumo conta sessões distintas, não linhas repetidas", () => {
  const datas = datasConsecutivas("2027-01-01", 40);
  const d = montarDescricao([...datas, ...datas]);
  assert.ok(d.endsWith("(40 sessoes)"), d);
});
test("montarDescricao: no limite exato de 255 caracteres mantém a lista; com mais uma data, resume", () => {
  const dezoito = montarDescricao(datasConsecutivas("2027-01-01", 18));
  assert.ok(dezoito.startsWith("Atendimentos psicologicos realizados em: "), dezoito);
  assert.equal(dezoito.length, 255);

  const dezenove = montarDescricao(datasConsecutivas("2027-01-01", 19));
  assert.ok(dezenove.startsWith("Atendimentos psicologicos realizados de "), dezenove);
  assert.ok(dezenove.endsWith("(19 sessoes)"), dezenove);
});

// ---------------------------------------------------------------- Recibo

const base = {
  cpfPagador: CPF_B,
  cpfBeneficiario: CPF_B,
  valor: 150,
  dataPagamento: "2027-01-05",
  descricao: "x",
};
const ctx = { cpfEmissor: CPF_A, hoje: "2027-01-20" };

function falha(recibo, contexto = ctx) {
  const r = validarRecibo({ ...base, ...recibo }, contexto);
  assert.equal(r.ok, false, `esperava recusa para ${JSON.stringify(recibo)}`);
  assert.equal(typeof r.motivo, "string");
  assert.ok(r.motivo.length > 0);
  return r.motivo;
}

test("validarRecibo: recibo correto passa", () => {
  assert.deepEqual(validarRecibo(base, ctx), { ok: true });
});
test("validarRecibo: aceita CPFs formatados", () => {
  const r = validarRecibo(
    { ...base, cpfPagador: "529.982.247-25", cpfBeneficiario: "529.982.247-25" },
    { ...ctx, cpfEmissor: "111.444.777-35" },
  );
  assert.deepEqual(r, { ok: true });
});
test("validarRecibo: o profissional não pode ser o pagador", () => {
  const motivo = falha({ cpfPagador: CPF_A });
  assert.match(motivo, /profissional/);
  assert.match(motivo, /pagador/);
});
test("validarRecibo: o pagador igual ao emissor é pego mesmo com máscara", () => {
  falha({ cpfPagador: "111.444.777-35" });
});
test("validarRecibo: o profissional pode ser o beneficiário (só o pagador é vedado)", () => {
  assert.deepEqual(validarRecibo({ ...base, cpfBeneficiario: CPF_A }, ctx), { ok: true });
});
test("validarRecibo: CPF inválido do pagador ou do beneficiário", () => {
  assert.match(falha({ cpfPagador: "12345678900" }), /pagador/i);
  assert.match(falha({ cpfBeneficiario: "12345678900" }), /benefici/i);
  falha({ cpfPagador: "11111111111" });
  falha({ cpfPagador: "" });
});
test("validarRecibo: valor deve ficar entre zero (exclusive) e o máximo", () => {
  falha({ valor: 0 });
  falha({ valor: -10 });
  falha({ valor: 100000000 });
  falha({ valor: Number.NaN });
  falha({ valor: Number.POSITIVE_INFINITY });
  falha({ valor: undefined });
  falha({ valor: null });
  falha({ valor: "abc" });
  assert.deepEqual(validarRecibo({ ...base, valor: 0.01 }, ctx), { ok: true });
  assert.deepEqual(validarRecibo({ ...base, valor: 99999999.99 }, ctx), { ok: true });
  falha({ valor: 100000000.01 });
});
test("validarRecibo: data de pagamento futura é recusada, hoje é aceito", () => {
  falha({ dataPagamento: "2027-01-21" });
  assert.deepEqual(validarRecibo({ ...base, dataPagamento: "2027-01-20" }, ctx), { ok: true });
});
test("validarRecibo: data inexistente ou mal formatada é recusada", () => {
  falha({ dataPagamento: "2027-02-30" });
  falha({ dataPagamento: "05/01/2027" });
  falha({ dataPagamento: "" });
  falha({ dataPagamento: undefined });
});
test("validarRecibo: prazo vai até o último dia de fevereiro do ano seguinte", () => {
  const pagto = { dataPagamento: "2026-12-30" };
  falha(pagto, { ...ctx, hoje: "2027-03-01" });
  assert.deepEqual(validarRecibo({ ...base, ...pagto }, { ...ctx, hoje: "2027-02-28" }), {
    ok: true,
  });
});
test("validarRecibo: o prazo respeita ano bissexto", () => {
  const pagto = { dataPagamento: "2027-12-30" };
  assert.deepEqual(validarRecibo({ ...base, ...pagto }, { ...ctx, hoje: "2028-02-29" }), {
    ok: true,
  });
  falha(pagto, { ...ctx, hoje: "2028-03-01" });
});
test("validarRecibo: motivo do prazo vencido fala em prazo", () => {
  assert.match(falha({ dataPagamento: "2026-12-30" }, { ...ctx, hoje: "2027-03-01" }), /prazo/i);
});
test("validarRecibo: descrição de até 255 caracteres passa, de 256 não", () => {
  assert.deepEqual(validarRecibo({ ...base, descricao: "a".repeat(255) }, ctx), { ok: true });
  assert.match(falha({ descricao: "a".repeat(256) }), /descri/i);
});
test("validarRecibo: descrição que não é texto é recusada", () => {
  falha({ descricao: undefined });
  falha({ descricao: null });
});
