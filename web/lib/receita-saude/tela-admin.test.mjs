import test from "node:test";
import assert from "node:assert/strict";
import { formatarMoeda } from "../formatar-moeda.js";
import { resumirConsumo } from "./consumo.js";
import { PRECO_PROCESSAMENTO_CENTAVOS } from "./constantes.js";
import {
  ROTA_ADMIN,
  linhaDaTabela,
  lerPedidoDeLiberacao,
  mesDaBusca,
  mesVizinho,
  montarTabela,
  navegacaoDoMes,
} from "./tela-admin.js";

// Tudo fictício: nomes inventados, UUIDs sem relação com ninguém, meses de 2027.
const DONO_A = "11111111-1111-4111-8111-111111111111";
const DONO_B = "22222222-2222-4222-8222-222222222222";
const DONO_C = "33333333-3333-4333-8333-333333333333";

// Linha no formato que tabelaAdminDoMes devolve (resumirConsumo + dados do usuário e do emissor).
function linha(extra = {}) {
  return {
    owner: DONO_A,
    nome: "Profissional Teste",
    plano: "gestao",
    modo: "exportacao",
    liberado: false,
    emissoes: 0,
    cancelamentos: 0,
    falhas: 0,
    processamentos: 0,
    valorCentavos: 0,
    ...extra,
  };
}

// ---------------------------------------------------------------- mês da busca

test("mesDaBusca aceita AAAA-MM válido e devolve o mês pedido", () => {
  assert.equal(mesDaBusca("2027-03", "2026-12-22"), "2027-03");
  assert.equal(mesDaBusca("2026-12", "2026-12-22"), "2026-12");
  assert.equal(mesDaBusca("2026-01", "2026-12-22"), "2026-01");
});

test("mesDaBusca cai no mês atual (de Brasília) quando falta ou é inválido", () => {
  const hoje = "2026-12-22";
  for (const ruim of [undefined, null, "", "2026-13", "2026-00", "2026-1", "26-12", "2026-12-01", "dezembro", " 2026-12", "1999-12", "3000-01"]) {
    assert.equal(mesDaBusca(ruim, hoje), "2026-12", `valor ${JSON.stringify(ruim)}`);
  }
});

test("mesDaBusca ignora valor que não é texto (mes repetido na URL vira lista)", () => {
  assert.equal(mesDaBusca(["2027-01", "2027-02"], "2026-12-22"), "2026-12");
  assert.equal(mesDaBusca({ mes: "2027-01" }, "2026-12-22"), "2026-12");
  assert.equal(mesDaBusca(202701, "2026-12-22"), "2026-12");
});

// ---------------------------------------------------------------- mês vizinho e navegação

test("mesVizinho vira o ano nas pontas", () => {
  assert.equal(mesVizinho("2026-12", 1), "2027-01");
  assert.equal(mesVizinho("2027-01", -1), "2026-12");
  assert.equal(mesVizinho("2027-06", 1), "2027-07");
  assert.equal(mesVizinho("2027-06", -1), "2027-05");
  assert.equal(mesVizinho("2027-06", 12), "2028-06");
});

test("mesVizinho devolve null fora do intervalo aceito ou com mês inválido", () => {
  assert.equal(mesVizinho("2000-01", -1), null);
  assert.equal(mesVizinho("2999-12", 1), null);
  assert.equal(mesVizinho("2027-13", 1), null);
  assert.equal(mesVizinho("abc", 1), null);
});

test("navegacaoDoMes no mês atual: anterior e próximo, sem link de 'mês atual'", () => {
  const nav = navegacaoDoMes("2026-12", "2026-12-22");
  assert.equal(nav.mes, "2026-12");
  assert.equal(nav.rotulo, "dezembro de 2026");
  assert.equal(nav.ehMesAtual, true);
  assert.deepEqual(nav.anterior, { mes: "2026-11", rotulo: "novembro de 2026", href: `${ROTA_ADMIN}?mes=2026-11` });
  assert.deepEqual(nav.proximo, { mes: "2027-01", rotulo: "janeiro de 2027", href: `${ROTA_ADMIN}?mes=2027-01` });
  assert.equal(nav.atual, null);
});

test("navegacaoDoMes em mês passado ou futuro oferece voltar ao mês atual", () => {
  const passado = navegacaoDoMes("2026-10", "2026-12-22");
  assert.equal(passado.ehMesAtual, false);
  assert.deepEqual(passado.atual, { mes: "2026-12", href: `${ROTA_ADMIN}?mes=2026-12` });

  const futuro = navegacaoDoMes("2027-05", "2026-12-22");
  assert.equal(futuro.ehMesAtual, false);
  assert.equal(futuro.proximo.mes, "2027-06");
  assert.equal(futuro.atual.mes, "2026-12");
});

// ---------------------------------------------------------------- linha da tabela

test("linhaDaTabela: bloqueado oferece Liberar; liberado oferece Bloquear", () => {
  const bloqueado = linhaDaTabela(linha({ liberado: false }));
  assert.equal(bloqueado.estadoRotulo, "Bloqueado");
  assert.equal(bloqueado.botaoRotulo, "Liberar");
  assert.equal(bloqueado.proximoLiberado, true);

  const liberado = linhaDaTabela(linha({ liberado: true }));
  assert.equal(liberado.estadoRotulo, "Liberado");
  assert.equal(liberado.botaoRotulo, "Bloquear");
  assert.equal(liberado.proximoLiberado, false);
});

test("linhaDaTabela: só liberado === true libera (valor estranho conta como bloqueado)", () => {
  for (const estranho of [undefined, null, "true", 1, "sim"]) {
    const v = linhaDaTabela(linha({ liberado: estranho }));
    assert.equal(v.liberado, false, `liberado ${JSON.stringify(estranho)}`);
    assert.equal(v.proximoLiberado, true);
  }
});

test("linhaDaTabela: modo Exportação ou Rebots, e Exportação para qualquer outro valor", () => {
  assert.equal(linhaDaTabela(linha({ modo: "rebots" })).modoRotulo, "Rebots");
  assert.equal(linhaDaTabela(linha({ modo: "exportacao" })).modoRotulo, "Exportação");
  assert.equal(linhaDaTabela(linha({ modo: undefined })).modoRotulo, "Exportação");
  assert.equal(linhaDaTabela(linha({ modo: "outro" })).modoRotulo, "Exportação");
});

test("linhaDaTabela: nome vazio ou ausente vira 'Sem nome'", () => {
  assert.equal(linhaDaTabela(linha({ nome: null })).nome, "Sem nome");
  assert.equal(linhaDaTabela(linha({ nome: "   " })).nome, "Sem nome");
  assert.equal(linhaDaTabela(linha({ nome: "  Profissional Teste " })).nome, "Profissional Teste");
});

test("linhaDaTabela: valor = processamentos x preço da constante, em reais (nunca fixo no código)", () => {
  const consumo = resumirConsumo(
    [
      { acao: "issue", sucesso: true, ambiente: "producao", ocorrido_em: "2027-03-10T15:00:00Z" },
      { acao: "issue", sucesso: true, ambiente: "producao", ocorrido_em: "2027-03-11T15:00:00Z" },
      { acao: "cancel", sucesso: true, ambiente: "producao", ocorrido_em: "2027-03-12T15:00:00Z" },
      { acao: "issue", sucesso: false, ambiente: "producao", ocorrido_em: "2027-03-13T15:00:00Z" },
    ],
    "2027-03",
  );
  const v = linhaDaTabela(linha(consumo));
  assert.equal(v.processamentos, 4);
  assert.equal(v.valor, formatarMoeda((4 * PRECO_PROCESSAMENTO_CENTAVOS) / 100));
  // O mesmo número que o consumo do profissional mostra (resumirConsumo).
  assert.equal(v.valor, formatarMoeda(consumo.valorCentavos / 100));
});

test("linhaDaTabela: processamentos ausentes ou inválidos contam zero", () => {
  for (const ruim of [undefined, null, -3, 1.5, "7", NaN]) {
    const v = linhaDaTabela(linha({ processamentos: ruim }));
    assert.equal(v.processamentos, 0, `processamentos ${JSON.stringify(ruim)}`);
    assert.equal(v.valor, formatarMoeda(0));
  }
});

test("linhaDaTabela: só leva o necessário à tela (sem plano, sem contagens internas)", () => {
  const v = linhaDaTabela(linha({ liberado: true, modo: "rebots", processamentos: 2, emissoes: 1, falhas: 1 }));
  assert.deepEqual(Object.keys(v).sort(), [
    "botaoRotulo",
    "estadoRotulo",
    "liberado",
    "modoRotulo",
    "nome",
    "owner",
    "processamentos",
    "proximoLiberado",
    "valor",
  ]);
});

// ---------------------------------------------------------------- tabela e totais

test("montarTabela soma só o que a tabela mostra e conta os liberados", () => {
  const t = montarTabela([
    linha({ owner: DONO_A, nome: "Profissional A", liberado: true, modo: "rebots", processamentos: 10 }),
    linha({ owner: DONO_B, nome: "Profissional B", liberado: false, processamentos: 0 }),
    linha({ owner: DONO_C, nome: "Profissional C", liberado: true, modo: "rebots", processamentos: 3 }),
  ]);
  assert.equal(t.vazia, false);
  assert.equal(t.linhas.length, 3);
  assert.deepEqual(t.linhas.map((l) => l.owner), [DONO_A, DONO_B, DONO_C]);
  assert.equal(t.totais.profissionais, 3);
  assert.equal(t.totais.liberados, 2);
  assert.equal(t.totais.processamentos, 13);
  assert.equal(t.totais.valor, formatarMoeda((13 * PRECO_PROCESSAMENTO_CENTAVOS) / 100));
  assert.equal(t.totais.rotuloProfissionais, "3 profissionais");
  assert.equal(t.totais.rotuloLiberados, "2 liberados");
});

test("montarTabela: singular e vazia", () => {
  const um = montarTabela([linha({ liberado: true, processamentos: 1 })]);
  assert.equal(um.totais.rotuloProfissionais, "1 profissional");
  assert.equal(um.totais.rotuloLiberados, "1 liberado");

  const nenhum = montarTabela([]);
  assert.equal(nenhum.vazia, true);
  assert.equal(nenhum.totais.processamentos, 0);
  assert.equal(nenhum.totais.valor, formatarMoeda(0));
  assert.equal(nenhum.totais.rotuloLiberados, "0 liberados");
});

test("montarTabela: entrada que não é lista, ou linha sem dono, não quebra", () => {
  assert.equal(montarTabela(undefined).vazia, true);
  assert.equal(montarTabela(null).vazia, true);
  const t = montarTabela([null, {}, { nome: "Sem dono", processamentos: 5 }, linha({ owner: DONO_A, processamentos: 2 })]);
  assert.equal(t.linhas.length, 1);
  assert.equal(t.totais.processamentos, 2);
});

test("a tabela não carrega franquia, excedente nem o pacote do dono com a Rebots", () => {
  const t = montarTabela([linha({ liberado: true, modo: "rebots", processamentos: 400 })]);
  const texto = JSON.stringify(t).toLowerCase();
  for (const proibido of ["franquia", "excedente", "pacote", "contrato", "incluso", "incluído"]) {
    assert.equal(texto.includes(proibido), false, proibido);
  }
});

// ---------------------------------------------------------------- pedido de liberação

function formulario(campos) {
  const f = new FormData();
  for (const [chave, valor] of Object.entries(campos)) f.set(chave, valor);
  return f;
}

test("lerPedidoDeLiberacao lê só o dono (uuid) e o estado desejado", () => {
  assert.deepEqual(lerPedidoDeLiberacao(formulario({ owner: DONO_A, liberado: "true" })), { owner: DONO_A, liberado: true });
  assert.deepEqual(lerPedidoDeLiberacao(formulario({ owner: DONO_B, liberado: "false" })), { owner: DONO_B, liberado: false });
});

test("lerPedidoDeLiberacao ignora qualquer outro campo do formulário", () => {
  const pedido = lerPedidoDeLiberacao(formulario({ owner: DONO_A, liberado: "true", role: "admin", plano: "gestao", modo: "rebots" }));
  assert.deepEqual(Object.keys(pedido).sort(), ["liberado", "owner"]);
});

test("lerPedidoDeLiberacao recusa dono ausente ou fora do formato de uuid", () => {
  for (const owner of [undefined, "", "abc", "1", "11111111-1111-4111-8111-11111111111", `${DONO_A}x`, `${DONO_A}'; drop table "Usuarios"; --`, "../../etc"]) {
    const campos = owner === undefined ? { liberado: "true" } : { owner, liberado: "true" };
    assert.deepEqual(lerPedidoDeLiberacao(formulario(campos)), { error: "Profissional inválido." }, `owner ${JSON.stringify(owner)}`);
  }
});

test("lerPedidoDeLiberacao recusa estado desejado que não seja exatamente true ou false", () => {
  for (const alvo of [undefined, "", "on", "1", "TRUE", "sim", "talvez"]) {
    const campos = alvo === undefined ? { owner: DONO_A } : { owner: DONO_A, liberado: alvo };
    const r = lerPedidoDeLiberacao(formulario(campos));
    assert.ok(r.error, `liberado ${JSON.stringify(alvo)}`);
    assert.equal(r.owner, undefined);
  }
});

test("lerPedidoDeLiberacao recusa arquivo no lugar do texto e formulário ausente", () => {
  const f = new FormData();
  f.set("owner", new Blob(["x"]), "x.txt");
  f.set("liberado", "true");
  assert.deepEqual(lerPedidoDeLiberacao(f), { error: "Profissional inválido." });
  assert.deepEqual(lerPedidoDeLiberacao(undefined), { error: "Profissional inválido." });
  assert.deepEqual(lerPedidoDeLiberacao(null), { error: "Profissional inválido." });
});
