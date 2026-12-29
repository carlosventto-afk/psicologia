// Smoke das páginas /privacidade e /termos-operador (sem login), a 375px e desktop.
// Rodar com o preview standalone no ar, de dentro de web/:
//   BASE=http://localhost:3100 node --env-file=.env.local scripts/smoke-privacidade.mjs
// Contra o site no ar, o cookie pv_id fixo evita poluir o funil; as visitas são apagadas no fim.
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

const BASE = process.env.BASE ?? "http://localhost:3100";
const PV = randomUUID();
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
let falhas = 0;
const ok = (nome, cond, detalhe = "") => {
  if (!cond) falhas++;
  console.log(`${cond ? "PASS" : "FAIL"} ${nome}${detalhe ? ` — ${detalhe}` : ""}`);
};

async function main() {
  const browser = await chromium.launch();
  try {
    const host = new URL(BASE).hostname;
    const contexto = await browser.newContext({
      viewport: { width: 375, height: 800 },
      storageState: {
        cookies: [{ name: "pv_id", value: PV, domain: host, path: "/", httpOnly: false, secure: false, sameSite: "Lax", expires: -1 }],
        origins: [],
      },
    });
    const page = await contexto.newPage();
    const errosJs = [];
    page.on("pageerror", (e) => errosJs.push(e.message));

    for (const [rota, titulo] of [
      ["/privacidade", "Política de Privacidade"],
      ["/termos-operador", "Termo de Operador de Dados"],
    ]) {
      const resp = await page.goto(`${BASE}${rota}`);
      ok(`${rota} responde 200 sem login`, resp.status() === 200 && new URL(page.url()).pathname === rota, `${resp.status()} ${page.url()}`);
      ok(`${rota} mostra o título`, await page.locator("h1", { hasText: titulo }).count() === 1);
      ok(`${rota} avisa que é minuta`, await page.getByText("Minuta — em revisão jurídica").count() === 1);
      const corpo = await page.locator("body").innerText();
      ok(`${rota} lista Gemini e Supabase`, corpo.includes("Google Gemini") && corpo.includes("Supabase"));
      const largura = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
      ok(`${rota} sem rolagem horizontal a 375px`, largura[0] <= largura[1], `${largura[0]} <= ${largura[1]}`);
    }

    await page.goto(`${BASE}/privacidade`);
    ok("privacidade cita 30 e 90 dias", /30 dias/.test(await page.locator("body").innerText()) && /90 dias/.test(await page.locator("body").innerText()));

    await page.goto(`${BASE}/`);
    await page.locator('footer a[href="/privacidade"]').click();
    await page.waitForURL("**/privacidade");
    ok("link Privacidade no rodapé da home leva à página", new URL(page.url()).pathname === "/privacidade");

    ok("nenhum erro de JavaScript", errosJs.length === 0, errosJs.join(" | "));
  } finally {
    await browser.close();
    const { error } = await admin.from("VisitaPagina").delete().eq("sessao_id", PV);
    if (error) console.error("ERRO NA LIMPEZA de VisitaPagina:", error.message);
  }
  console.log(falhas === 0 ? "Todas as verificações passaram." : `${falhas} verificação(ões) falharam.`);
  process.exitCode = falhas === 0 ? 0 : 1;
}
main();
