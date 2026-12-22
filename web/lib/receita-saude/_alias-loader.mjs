// Hook de resolução de módulos só para os testes (helper, não é teste): deixa o `node --test`
// importar código de servidor que usa o alias "@/" do Next, como web/lib/data/carne-leao.js.
//
//   register(new URL("./_alias-loader.mjs", import.meta.url));
//   const { listarPagamentosElegiveis } = await import("../data/carne-leao.js");
//
//  - "@/x/y" vira <raiz de web>/x/y(.js | /index.js);
//  - "@/lib/supabase/server" (que puxa next/headers e o SSR do Supabase) vira um stub cujo
//    createClient() devolve o que o teste pôs em globalThis.__supabaseDeTeste.

import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const RAIZ = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));

const STUB_SUPABASE_SERVER =
  "data:text/javascript," +
  encodeURIComponent("export async function createClient() { return globalThis.__supabaseDeTeste; }");

function arquivoDoAlias(especificador) {
  const base = path.join(RAIZ, especificador.slice(2));
  return [base, `${base}.js`, path.join(base, "index.js")].find((c) => existsSync(c) && statSync(c).isFile());
}

export async function resolve(especificador, contexto, proximo) {
  if (especificador === "@/lib/supabase/server") {
    return { url: STUB_SUPABASE_SERVER, shortCircuit: true };
  }
  if (especificador.startsWith("@/")) {
    const arquivo = arquivoDoAlias(especificador);
    if (!arquivo) throw new Error(`Alias de teste sem arquivo: ${especificador}`);
    return proximo(pathToFileURL(arquivo).href, contexto);
  }
  return proximo(especificador, contexto);
}
