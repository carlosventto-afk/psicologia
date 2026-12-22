import test from "node:test";
import assert from "node:assert/strict";
import { criarFakeSupabase } from "./_fake-supabase.mjs";

function base() {
  return criarFakeSupabase({
    Item: [
      { id: 1, dono: "a", valor: 10, ate: null, nome: "um" },
      { id: 2, dono: "a", valor: 20, ate: "2026-12-21T10:00:00.000Z", nome: "dois" },
      { id: 3, dono: "b", valor: 30, ate: "2026-12-21T12:00:00+00:00", nome: "tres" },
      { id: 4, dono: "b", valor: 40, ate: "2026-12-22T09:00:00Z", nome: "quatro" },
    ],
  });
}

async function ids(consulta) {
  const { data, error } = await consulta;
  assert.equal(error, null);
  return data.map((l) => l.id);
}

test("select sem filtro devolve todas as linhas; tabela inexistente devolve erro 42P01", async () => {
  const fake = base();
  assert.deepEqual(await ids(fake.from("Item").select("*")), [1, 2, 3, 4]);
  const r = await fake.from("Nada").select("*");
  assert.equal(r.data, null);
  assert.equal(r.error.code, "42P01");
});

test("eq, is, in, not, lt, lte, gt, gte", async () => {
  const fake = base();
  assert.deepEqual(await ids(fake.from("Item").select("id").eq("dono", "b")), [3, 4]);
  assert.deepEqual(await ids(fake.from("Item").select("id").is("ate", null)), [1]);
  assert.deepEqual(await ids(fake.from("Item").select("id").in("id", [2, 4, 9])), [2, 4]);
  assert.deepEqual(await ids(fake.from("Item").select("id").not("dono", "eq", "a")), [3, 4]);
  assert.deepEqual(await ids(fake.from("Item").select("id").not("ate", "is", null)), [2, 3, 4]);
  assert.deepEqual(await ids(fake.from("Item").select("id").lt("valor", 30)), [1, 2]);
  assert.deepEqual(await ids(fake.from("Item").select("id").lte("valor", 30)), [1, 2, 3]);
  assert.deepEqual(await ids(fake.from("Item").select("id").gt("valor", 30)), [4]);
  assert.deepEqual(await ids(fake.from("Item").select("id").gte("valor", 30)), [3, 4]);
});

test("comparação com nulo segue o SQL: lt, gt e eq nunca casam com coluna nula", async () => {
  const fake = base();
  // A linha 1 tem ate = null: não entra em lt nem em gt, nem em not(eq).
  assert.deepEqual(await ids(fake.from("Item").select("id").lt("ate", "2099-01-01T00:00:00Z")), [2, 3, 4]);
  assert.deepEqual(await ids(fake.from("Item").select("id").gt("ate", "2000-01-01T00:00:00Z")), [2, 3, 4]);
  assert.deepEqual(await ids(fake.from("Item").select("id").not("ate", "eq", "2026-12-21T10:00:00Z")), [3, 4]);
});

test("datas ISO são comparadas pelo instante, não pelo texto", async () => {
  const fake = base();
  // 10:00:00.000Z e 10:00:00Z são o mesmo instante; +00:00 e Z também.
  assert.deepEqual(await ids(fake.from("Item").select("id").eq("ate", "2026-12-21T10:00:00Z")), [2]);
  assert.deepEqual(await ids(fake.from("Item").select("id").lte("ate", "2026-12-21T12:00:00.000Z")), [2, 3]);
  assert.deepEqual(await ids(fake.from("Item").select("id").gt("ate", "2026-12-21T12:00:00Z")), [4]);
});

test("or na forma simples col.op.valor separada por vírgula", async () => {
  const fake = base();
  assert.deepEqual(
    await ids(fake.from("Item").select("id").or("ate.is.null,ate.lt.2026-12-21T11:00:00.000Z")),
    [1, 2]
  );
  assert.deepEqual(await ids(fake.from("Item").select("id").or("id.in.(3,4),valor.eq.10")), [1, 3, 4]);
  assert.deepEqual(await ids(fake.from("Item").select("id").or("dono.eq.a,valor.gte.40").eq("id", 2)), [2]);
});

test("or com operador desconhecido falha alto, não filtra errado", async () => {
  const fake = base();
  await assert.rejects(async () => fake.from("Item").select("id").or("id.fts.3"), /operador/i);
});

test("order (ascendente por padrão, nulos por último; descendente, nulos primeiro) e limit", async () => {
  const fake = base();
  assert.deepEqual(await ids(fake.from("Item").select("id").order("ate")), [2, 3, 4, 1]);
  assert.deepEqual(await ids(fake.from("Item").select("id").order("ate", { ascending: false })), [1, 4, 3, 2]);
  assert.deepEqual(await ids(fake.from("Item").select("id").order("ate", { nullsFirst: true })), [1, 2, 3, 4]);
  assert.deepEqual(await ids(fake.from("Item").select("id").order("valor", { ascending: false }).limit(2)), [4, 3]);
  assert.deepEqual(
    await ids(fake.from("Item").select("id").order("dono").order("valor", { ascending: false })),
    [2, 1, 4, 3]
  );
});

test("select projeta só as colunas pedidas e recusa relação embutida", async () => {
  const fake = base();
  const { data } = await fake.from("Item").select("id, nome").eq("id", 1);
  assert.deepEqual(data, [{ id: 1, nome: "um" }]);
  const todas = await fake.from("Item").select("*").eq("id", 1);
  assert.deepEqual(Object.keys(todas.data[0]).sort(), ["ate", "dono", "id", "nome", "valor"]);
  await assert.rejects(async () => fake.from("Item").select("id, Outra(nome)"), /não suportad/i);
});

test("maybeSingle: zero linhas vira null, uma linha vira objeto, várias viram erro PGRST116", async () => {
  const fake = base();
  assert.deepEqual(await fake.from("Item").select("id").eq("id", 99).maybeSingle(), { data: null, error: null });
  assert.deepEqual(await fake.from("Item").select("id").eq("id", 2).maybeSingle(), { data: { id: 2 }, error: null });
  const varias = await fake.from("Item").select("id").eq("dono", "a").maybeSingle();
  assert.equal(varias.data, null);
  assert.equal(varias.error.code, "PGRST116");
});

test("single: exige exatamente uma linha", async () => {
  const fake = base();
  assert.deepEqual(await fake.from("Item").select("id").eq("id", 3).single(), { data: { id: 3 }, error: null });
  const nenhuma = await fake.from("Item").select("id").eq("id", 99).single();
  assert.equal(nenhuma.data, null);
  assert.equal(nenhuma.error.code, "PGRST116");
});

test("o resultado é cópia: mudar o que voltou não muda a tabela", async () => {
  const fake = base();
  const { data } = await fake.from("Item").select("*").eq("id", 1).single();
  data.nome = "mudado";
  assert.equal(fake.tabelas.Item[0].nome, "um");
});

test("insert grava cópia e devolve data null sem select; com select devolve a linha gravada", async () => {
  const fake = base();
  const original = { id: 5, dono: "c", valor: 50, ate: null, nome: "cinco" };
  const sem = await fake.from("Item").insert(original);
  assert.deepEqual(sem, { data: null, error: null });
  assert.equal(fake.tabelas.Item.length, 5);
  original.nome = "mudado depois";
  assert.equal(fake.tabelas.Item[4].nome, "cinco");

  const com = await fake.from("Item").insert([{ id: 6, nome: "seis" }, { id: 7, nome: "sete" }]).select("id");
  assert.deepEqual(com.data, [{ id: 6 }, { id: 7 }]);
  const um = await fake.from("Item").insert({ id: 8, nome: "oito" }).select("id, nome").single();
  assert.deepEqual(um.data, { id: 8, nome: "oito" });
});

test("insert respeita chaves únicas (simples e composta) e devolve 23505 sem gravar nada do lote", async () => {
  const fake = criarFakeSupabase(
    { Chave: [{ ambiente: "sandbox", a: 1, b: 1 }] },
    { unicas: { Chave: ["ambiente", ["a", "b"]] } }
  );
  const dup = await fake.from("Chave").insert({ ambiente: "sandbox", a: 9, b: 9 });
  assert.equal(dup.error.code, "23505");
  assert.equal(dup.data, null);

  const dupComposta = await fake.from("Chave").insert({ ambiente: "producao", a: 1, b: 1 });
  assert.equal(dupComposta.error.code, "23505");

  const lote = await fake.from("Chave").insert([
    { ambiente: "producao", a: 2, b: 2 },
    { ambiente: "sandbox", a: 3, b: 3 },
  ]);
  assert.equal(lote.error.code, "23505");
  assert.equal(fake.tabelas.Chave.length, 1, "lote com conflito não grava a primeira linha");

  const duplicadaNoProprioLote = await fake.from("Chave").insert([
    { ambiente: "producao", a: 2, b: 2 },
    { ambiente: "producao", a: 3, b: 3 },
  ]);
  assert.equal(duplicadaNoProprioLote.error.code, "23505");

  const ok = await fake.from("Chave").insert({ ambiente: "producao", a: 2, b: 2 });
  assert.equal(ok.error, null);
  assert.equal(fake.tabelas.Chave.length, 2);
});

test("chave única ignora nulos, como o SQL", async () => {
  const fake = criarFakeSupabase({ T: [{ x: null }] }, { unicas: { T: ["x"] } });
  const r = await fake.from("T").insert({ x: null });
  assert.equal(r.error, null);
  assert.equal(fake.tabelas.T.length, 2);
});

test("autoId numera as linhas novas da tabela configurada", async () => {
  const fake = criarFakeSupabase({ R: [{ id: 7 }], S: [] }, { autoId: { R: "id" } });
  const a = await fake.from("R").insert({ nome: "x" }).select("id").single();
  const b = await fake.from("R").insert({ nome: "y" }).select("id").single();
  assert.equal(a.data.id, 8);
  assert.equal(b.data.id, 9);
  const explicito = await fake.from("R").insert({ id: 100 }).select("id").single();
  assert.equal(explicito.data.id, 100);
  const semConfig = await fake.from("S").insert({ nome: "z" });
  assert.equal(semConfig.error, null);
  assert.equal("id" in fake.tabelas.S[0], false);
});

test("update muda só as linhas filtradas; sem select devolve data null; com select devolve as afetadas", async () => {
  const fake = base();
  const sem = await fake.from("Item").update({ nome: "x" }).eq("dono", "a");
  assert.deepEqual(sem, { data: null, error: null });
  assert.deepEqual(
    fake.tabelas.Item.map((l) => l.nome),
    ["x", "x", "tres", "quatro"]
  );

  const com = await fake.from("Item").update({ valor: 0 }).eq("dono", "b").select("id, valor");
  assert.deepEqual(com.data, [{ id: 3, valor: 0 }, { id: 4, valor: 0 }]);

  const nenhuma = await fake.from("Item").update({ valor: 1 }).eq("id", 99).select("id");
  assert.deepEqual(nenhuma, { data: [], error: null });

  const um = await fake.from("Item").update({ nome: "y" }).eq("id", 1).select("id").maybeSingle();
  assert.deepEqual(um.data, { id: 1 });
});

test("update condicional é atômico: de duas reservas simultâneas só uma devolve a linha", async () => {
  const fake = criarFakeSupabase({ Reserva: [{ ambiente: "sandbox", ate: null }] });
  const tentar = () => fake.from("Reserva").update({ ate: "2026-12-21T12:00:30.000Z" }).eq("ambiente", "sandbox").is("ate", null).select("ambiente");
  const [a, b] = await Promise.all([tentar(), tentar()]);
  assert.deepEqual([a.data.length, b.data.length].sort(), [0, 1]);
});

test("delete remove as linhas filtradas e, com select, devolve as removidas", async () => {
  const fake = base();
  const r = await fake.from("Item").delete().eq("dono", "a").select("id");
  assert.deepEqual(r.data, [{ id: 1 }, { id: 2 }]);
  assert.deepEqual(fake.tabelas.Item.map((l) => l.id), [3, 4]);
  const sem = await fake.from("Item").delete().eq("id", 3);
  assert.deepEqual(sem, { data: null, error: null });
  assert.deepEqual(fake.tabelas.Item.map((l) => l.id), [4]);
});

test("a consulta é preguiçosa e roda uma vez só: sem await a escrita não acontece", async () => {
  const fake = base();
  fake.from("Item").update({ nome: "nunca" }).eq("id", 1); // sem await
  assert.equal(fake.tabelas.Item[0].nome, "um");

  const consulta = fake.from("Item").update({ valor: 11 }).eq("id", 1);
  await consulta;
  await consulta; // segunda espera não repete a escrita
  assert.equal(fake.operacoes.filter((o) => o.op === "update").length, 1);
});

test("operacoes registra cada escrita com a tabela e quantas linhas afetou", async () => {
  const fake = base();
  await fake.from("Item").update({ nome: "x" }).eq("dono", "a");
  await fake.from("Item").insert({ id: 9 });
  await fake.from("Item").delete().eq("id", 9);
  await fake.from("Item").select("*");
  assert.deepEqual(fake.operacoes, [
    { tabela: "Item", op: "update", afetadas: 2 },
    { tabela: "Item", op: "insert", afetadas: 1 },
    { tabela: "Item", op: "delete", afetadas: 1 },
  ]);
});

test("range é inclusivo nas duas pontas, vem depois da ordem e do filtro", async () => {
  const fake = base();
  assert.deepEqual(await ids(fake.from("Item").select("id").order("id").range(0, 1)), [1, 2]);
  assert.deepEqual(await ids(fake.from("Item").select("id").order("id").range(1, 2)), [2, 3]);
  assert.deepEqual(await ids(fake.from("Item").select("id").order("id").range(3, 9)), [4], "além do fim: só o que existe");
  assert.deepEqual(await ids(fake.from("Item").select("id").order("id").range(4, 9)), []);
  assert.deepEqual(await ids(fake.from("Item").select("id").eq("dono", "b").order("id").range(1, 5)), [4]);
});

test("maxLinhas imita o teto do PostgREST: um select devolve no máximo N linhas, mesmo com range maior", async () => {
  const fake = criarFakeSupabase({ Item: [1, 2, 3, 4, 5].map((id) => ({ id })) }, { maxLinhas: 2 });
  assert.deepEqual(await ids(fake.from("Item").select("id").order("id")), [1, 2]);
  assert.deepEqual(await ids(fake.from("Item").select("id").order("id").range(0, 99)), [1, 2]);
  assert.deepEqual(await ids(fake.from("Item").select("id").order("id").range(2, 99)), [3, 4]);
  assert.deepEqual(await ids(fake.from("Item").select("id").order("id").limit(1)), [1]);
});
