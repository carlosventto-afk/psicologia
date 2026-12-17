// O Supabase devolve no maximo 1000 linhas por consulta, sem avisar. Le tudo em
// paginas. montarQuery() devolve a consulta nova a cada pagina, com ordem estavel.
const POR_PAGINA = 1000;

export async function lerEmPaginas(montarQuery) {
  const linhas = [];
  for (let de = 0; ; de += POR_PAGINA) {
    const { data, error } = await montarQuery().range(de, de + POR_PAGINA - 1);
    if (error) throw new Error(error.message);
    linhas.push(...data);
    if (data.length < POR_PAGINA) return linhas;
  }
}
