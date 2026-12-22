// Fake de Supabase em memória para os testes do Receita Saúde (helper, não é teste).
// Generaliza o fake de web/lib/nfse-entrega.test.mjs: tabelas em memória e um query
// builder encadeável que só roda quando é aguardado (como o do supabase-js).
//
// Suporta exatamente o que os módulos de web/lib/receita-saude usam:
//   from(t).select / insert / update / delete
//   filtros: eq, is, in, not, lt, lte, gt, gte, or (forma simples "col.op.valor,...")
//   order, limit, range (inclusivo nas duas pontas) e os terminais maybeSingle() / single()
//   (ou aguardar o builder).
//   `update/insert/delete(...).select()` devolve as linhas afetadas.
//
// Semântica de SQL onde importa: comparação com nulo nunca casa (lt/gt/eq/neq/not),
// `not` de um nulo continua não casando, ordem ascendente põe nulos por último e a
// descendente, primeiro. Datas ISO ("YYYY-MM-DDT...") são comparadas pelo instante.
//
// Opções (2º argumento de criarFakeSupabase):
//   unicas: { Tabela: ["col", ["colA", "colB"]] }  chaves únicas; o insert que as
//           violar devolve { error: { code: "23505" } } sem gravar nada do lote.
//           (Só o insert confere; update não valida unicidade.)
//   autoId: { Tabela: "id" }  numera a coluna (máximo + 1) quando o insert não a traz.
//   maxLinhas: N  imita o teto de linhas por resposta do PostgREST (1000 por padrão no
//           Supabase): um select devolve no máximo N linhas, mesmo com limit/range maiores.
//
// Fora do escopo (falha alto em vez de devolver dado errado): relações embutidas no
// select ("Outra(col)"), alias, upsert, rpc.
//
// `fake.tabelas` é o próprio objeto passado (mutável e inspecionável nos testes) e
// `fake.operacoes` registra cada escrita: { tabela, op, afetadas }.

const OPERADORES = new Set(["eq", "neq", "is", "in", "lt", "lte", "gt", "gte"]);
const ISO_DATA_HORA = /^\d{4}-\d{2}-\d{2}T/;
const NOME_DE_COLUNA = /^[A-Za-z_][A-Za-z0-9_]*$/;

function numerico(v) {
  return typeof v === "string" && v.trim() !== "" && !Number.isNaN(Number(v));
}

// Compara a e b. Devolve <0, 0, >0, ou null quando algum lado é nulo (SQL: desconhecido).
function comparar(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) return null;
  if (typeof a === "number" && numerico(b)) b = Number(b);
  else if (typeof b === "number" && numerico(a)) a = Number(a);
  if (typeof a === "string" && typeof b === "string" && ISO_DATA_HORA.test(a) && ISO_DATA_HORA.test(b)) {
    a = Date.parse(a);
    b = Date.parse(b);
  }
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

// Predicado em lógica de três valores: true, false ou null (desconhecido).
function criarPredicado(coluna, operador, valor) {
  if (!OPERADORES.has(operador)) {
    throw new Error(`Fake do Supabase: operador não suportado: ${operador}`);
  }
  return (linha) => {
    const atual = linha[coluna];
    switch (operador) {
      case "is":
        return valor === null ? atual === null || atual === undefined : atual === valor;
      case "in": {
        if (atual === null || atual === undefined) return null;
        return valor.some((v) => comparar(atual, v) === 0);
      }
      default: {
        const c = comparar(atual, valor);
        if (c === null) return null;
        if (operador === "eq") return c === 0;
        if (operador === "neq") return c !== 0;
        if (operador === "lt") return c < 0;
        if (operador === "lte") return c <= 0;
        if (operador === "gt") return c > 0;
        return c >= 0; // gte
      }
    }
  };
}

// "col.op.valor" -> predicado. O valor pode ter pontos (timestamps) e, no `in`, vir
// como "(a,b)".
function predicadoDeTexto(item) {
  const primeiro = item.indexOf(".");
  const segundo = item.indexOf(".", primeiro + 1);
  if (primeiro < 1 || segundo < 0) throw new Error(`Fake do Supabase: filtro or inválido: ${item}`);
  const coluna = item.slice(0, primeiro);
  const operador = item.slice(primeiro + 1, segundo);
  const bruto = item.slice(segundo + 1);
  let valor;
  if (operador === "in") {
    valor = bruto
      .replace(/^\(|\)$/g, "")
      .split(",")
      .map((v) => v.trim().replace(/^"|"$/g, ""));
  } else if (bruto === "null") valor = null;
  else if (bruto === "true") valor = true;
  else if (bruto === "false") valor = false;
  else valor = bruto;
  return criarPredicado(coluna, operador, valor);
}

// Divide "a.eq.1,b.in.(2,3)" nas vírgulas de fora dos parênteses.
function dividirOr(texto) {
  const itens = [];
  let nivel = 0;
  let atual = "";
  for (const ch of texto) {
    if (ch === "(") nivel += 1;
    if (ch === ")") nivel -= 1;
    if (ch === "," && nivel === 0) {
      itens.push(atual);
      atual = "";
    } else atual += ch;
  }
  if (atual) itens.push(atual);
  return itens;
}

function colunasDoSelect(texto) {
  if (texto === undefined || texto === null || texto.trim() === "" || texto.trim() === "*") return null;
  const colunas = texto.split(",").map((c) => c.trim());
  for (const c of colunas) {
    if (c === "*") return null;
    if (!NOME_DE_COLUNA.test(c)) {
      throw new Error(`Fake do Supabase: select não suportado (relação embutida ou alias): ${c}`);
    }
  }
  return colunas;
}

function projetar(linha, colunas) {
  const copia = structuredClone(linha);
  if (!colunas) return copia;
  const parcial = {};
  for (const c of colunas) parcial[c] = copia[c];
  return parcial;
}

function violaUnicidade(candidata, existentes, chaves) {
  for (const chave of chaves) {
    const colunas = Array.isArray(chave) ? chave : [chave];
    // Como no SQL, nulo em qualquer coluna da chave nunca conflita.
    if (colunas.some((c) => candidata[c] === null || candidata[c] === undefined)) continue;
    if (existentes.some((l) => colunas.every((c) => l[c] === candidata[c]))) return colunas;
  }
  return null;
}

const ERRO_PGRST116 = {
  code: "PGRST116",
  message: "JSON object requested, multiple (or no) rows returned",
};

class Consulta {
  constructor(fake, nome) {
    this.fake = fake;
    this.nome = nome;
    this.op = "select";
    this.colunas = null;
    this.retorna = false;
    this.filtros = [];
    this.ordens = [];
    this.limite = null;
    this.faixa = null;
    this.patch = null;
    this.novas = null;
    this.terminal = null;
    this.promessa = null;
  }

  select(colunas = "*") {
    this.colunas = colunasDoSelect(colunas);
    this.retorna = true;
    return this;
  }

  insert(linhas) {
    this.op = "insert";
    this.novas = Array.isArray(linhas) ? linhas : [linhas];
    return this;
  }

  update(patch) {
    this.op = "update";
    this.patch = patch;
    return this;
  }

  delete() {
    this.op = "delete";
    return this;
  }

  eq(coluna, valor) {
    return this.filtrar(criarPredicado(coluna, "eq", valor));
  }

  is(coluna, valor) {
    return this.filtrar(criarPredicado(coluna, "is", valor));
  }

  in(coluna, valores) {
    return this.filtrar(criarPredicado(coluna, "in", valores));
  }

  lt(coluna, valor) {
    return this.filtrar(criarPredicado(coluna, "lt", valor));
  }

  lte(coluna, valor) {
    return this.filtrar(criarPredicado(coluna, "lte", valor));
  }

  gt(coluna, valor) {
    return this.filtrar(criarPredicado(coluna, "gt", valor));
  }

  gte(coluna, valor) {
    return this.filtrar(criarPredicado(coluna, "gte", valor));
  }

  not(coluna, operador, valor) {
    const interno = criarPredicado(coluna, operador, valor);
    return this.filtrar((linha) => {
      const r = interno(linha);
      return r === null ? null : !r;
    });
  }

  or(texto) {
    const predicados = dividirOr(texto).map(predicadoDeTexto);
    return this.filtrar((linha) => {
      let desconhecido = false;
      for (const p of predicados) {
        const r = p(linha);
        if (r === true) return true;
        if (r === null) desconhecido = true;
      }
      return desconhecido ? null : false;
    });
  }

  order(coluna, { ascending = true, nullsFirst } = {}) {
    // Padrão do PostgreSQL: nulos por último na ascendente, primeiro na descendente.
    this.ordens.push({ coluna, ascending, nulosPrimeiro: nullsFirst ?? !ascending });
    return this;
  }

  limit(n) {
    this.limite = n;
    return this;
  }

  // Como no PostgREST: posições inclusivas (range(0, 99) = as 100 primeiras linhas).
  range(de, ate) {
    this.faixa = [de, ate];
    return this;
  }

  maybeSingle() {
    this.terminal = "maybeSingle";
    return this;
  }

  single() {
    this.terminal = "single";
    return this;
  }

  filtrar(predicado) {
    this.filtros.push(predicado);
    return this;
  }

  // Aguardar o builder executa a consulta (uma vez só, mesmo que seja aguardado de novo).
  then(aoResolver, aoRejeitar) {
    this.promessa ??= new Promise((resolver) => resolver(this.executar()));
    return this.promessa.then(aoResolver, aoRejeitar);
  }

  casam(linha) {
    return this.filtros.every((f) => f(linha) === true);
  }

  executar() {
    const tabela = this.fake.tabelas[this.nome];
    if (!Array.isArray(tabela)) {
      return { data: null, error: { code: "42P01", message: `Tabela inexistente no fake: ${this.nome}` } };
    }
    if (this.op === "insert") return this.executarInsert(tabela);

    if (this.op === "update") {
      const alvo = tabela.filter((l) => this.casam(l));
      for (const linha of alvo) Object.assign(linha, structuredClone(this.patch));
      this.fake.operacoes.push({ tabela: this.nome, op: "update", afetadas: alvo.length });
      return this.resultado(this.retorna ? alvo.map((l) => projetar(l, this.colunas)) : null);
    }

    if (this.op === "delete") {
      const alvo = tabela.filter((l) => this.casam(l));
      for (const linha of alvo) tabela.splice(tabela.indexOf(linha), 1);
      this.fake.operacoes.push({ tabela: this.nome, op: "delete", afetadas: alvo.length });
      return this.resultado(this.retorna ? alvo.map((l) => projetar(l, this.colunas)) : null);
    }

    let linhas = tabela.filter((l) => this.casam(l));
    linhas = this.ordenar(linhas);
    if (this.faixa !== null) linhas = linhas.slice(this.faixa[0], this.faixa[1] + 1);
    if (this.limite !== null) linhas = linhas.slice(0, this.limite);
    linhas = linhas.slice(0, this.fake.maxLinhas);
    return this.resultado(linhas.map((l) => projetar(l, this.colunas)));
  }

  executarInsert(tabela) {
    const unicas = this.fake.unicas[this.nome] ?? [];
    const colunaId = this.fake.autoId[this.nome];
    const lote = [];
    for (const nova of this.novas) {
      const linha = structuredClone(nova);
      if (colunaId && (linha[colunaId] === undefined || linha[colunaId] === null)) {
        const todas = [...tabela, ...lote].map((l) => Number(l[colunaId]) || 0);
        linha[colunaId] = Math.max(0, ...todas) + 1;
      }
      const conflito = violaUnicidade(linha, [...tabela, ...lote], unicas);
      if (conflito) {
        return {
          data: null,
          error: {
            code: "23505",
            message: `duplicate key value violates unique constraint "${this.nome}_${conflito.join("_")}_key"`,
          },
        };
      }
      lote.push(linha);
    }
    tabela.push(...lote);
    this.fake.operacoes.push({ tabela: this.nome, op: "insert", afetadas: lote.length });
    return this.resultado(this.retorna ? lote.map((l) => projetar(l, this.colunas)) : null);
  }

  ordenar(linhas) {
    if (this.ordens.length === 0) return linhas;
    return [...linhas].sort((a, b) => {
      for (const { coluna, ascending, nulosPrimeiro } of this.ordens) {
        const va = a[coluna];
        const vb = b[coluna];
        const nulaA = va === null || va === undefined;
        const nulaB = vb === null || vb === undefined;
        if (nulaA || nulaB) {
          if (nulaA && nulaB) continue;
          return nulaA === nulosPrimeiro ? -1 : 1;
        }
        const c = comparar(va, vb);
        if (c !== 0) return ascending ? c : -c;
      }
      return 0;
    });
  }

  // Aplica o terminal (maybeSingle/single) ao conjunto de linhas devolvido.
  resultado(linhas) {
    if (linhas === null || this.terminal === null) return { data: linhas, error: null };
    if (this.terminal === "maybeSingle" && linhas.length === 0) return { data: null, error: null };
    if (linhas.length === 1) return { data: linhas[0], error: null };
    return { data: null, error: { ...ERRO_PGRST116 } };
  }
}

export function criarFakeSupabase(tabelas, { unicas = {}, autoId = {}, maxLinhas = Infinity } = {}) {
  const fake = {
    tabelas,
    unicas,
    autoId,
    maxLinhas,
    operacoes: [],
    from(nome) {
      return new Consulta(fake, nome);
    },
  };
  return fake;
}
