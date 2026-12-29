// Smoke da ciencia da privacidade (link do paciente + registro manual na ficha),
// com usuario e dados descartaveis (criados e apagados aqui). Dados ficticios.
//   BASE=http://localhost:3100 node --env-file=.env.local scripts/smoke-ciencia-privacidade.mjs
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";

const BASE = process.env.BASE ?? "http://localhost:3100";
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const suf = String(Date.now()).slice(-7);
const email = `smoke-ciencia-${suf}@example.invalid`;
const senha = `Smoke-${suf}-Xy!`;
const pvId = `smoke-ciencia-${suf}`;
const relatorio = [];
const ok = (nome, cond, detalhe = "") => {
  relatorio.push({ nome, ok: Boolean(cond) });
  console.log(`${cond ? "PASS" : "FAIL"} ${nome}${detalhe ? ` — ${detalhe}` : ""}`);
};
const falha = (r) => { if (r.error) throw new Error(r.error.message); return r.data; };
let userId = null;

async function limpar() {
  try {
    if (userId) {
      await admin.from("PropostaCompletarCadastro").delete().in("paciente_id", (await admin.from("Paciente").select("id").eq("owner", userId)).data?.map((p) => p.id) ?? []);
      await admin.from("TokenCompletarCadastro").delete().in("paciente_id", (await admin.from("Paciente").select("id").eq("owner", userId)).data?.map((p) => p.id) ?? []);
      await admin.from("Paciente").delete().eq("owner", userId); // CienciaPrivacidade cai em cascata
      await admin.from("Lead").delete().eq("email", email);
      await admin.from("Usuarios").delete().eq("id_user", userId);
      for (let i = 0; i < 3; i++) {
        await admin.auth.admin.deleteUser(userId);
        const { data } = await admin.auth.admin.getUserById(userId);
        if (!data?.user) break;
      }
    }
    await admin.from("VisitaPagina").delete().eq("sessao_id", pvId);
    console.log("Limpeza concluída.");
  } catch (e) {
    console.error("ERRO NA LIMPEZA — conferir manualmente:", e.message, { userId });
  }
}

async function main() {
  const browser = await chromium.launch();
  try {
    const u = falha(await admin.auth.admin.createUser({ email, password: senha, email_confirm: true }));
    userId = u.user.id;
    falha(await admin.from("Usuarios").insert({ id_user: userId, nome: "Smoke Profissional", email, contato: 11999990003, role: "psicologo", aprovado: true, plano: "gestao", crp_conferido: false }));
    const p1 = falha(await admin.from("Paciente").insert({ owner: userId, nome: "Paciente Link Smoke" }).select("id").single()).id;
    const p2 = falha(await admin.from("Paciente").insert({ owner: userId, nome: "Paciente Manual Smoke" }).select("id").single()).id;
    const token = `smoke-${suf}-tok`;
    falha(await admin.from("TokenCompletarCadastro").insert({ paciente_id: p1, token, expira_em: new Date(Date.now() + 86400000).toISOString() }));

    const ctxPub = await browser.newContext({ viewport: { width: 375, height: 800 } });
    await ctxPub.addCookies([{ name: "pv_id", value: pvId, url: BASE }]);
    const pub = await ctxPub.newPage();
    const erros = [];
    pub.on("pageerror", (e) => erros.push(e.message));
    await pub.goto(`${BASE}/completar-cadastro/${token}`);
    ok("link mostra bloco de privacidade", (await pub.locator("legend", { hasText: "Privacidade" }).count()) === 1);
    ok("link aponta para /privacidade", (await pub.locator('a[href="/privacidade"]').count()) === 1);
    ok("sem rolagem horizontal a 375px", await pub.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

    await pub.click('button:has-text("Enviar atualização")');
    await pub.waitForTimeout(800);
    ok("sem marcar a ciência o envio não acontece", (await pub.locator("text=Recebemos suas informações").count()) === 0);
    ok("nenhuma proposta criada sem ciência", (falha(await admin.from("PropostaCompletarCadastro").select("id").eq("paciente_id", p1))).length === 0);

    await pub.check('input[name="ciente"]');
    await pub.check('input[value="responsavel"]');
    ok("responsável legal pede o nome", (await pub.locator("#nome_declarante").count()) === 1);
    await pub.click('button:has-text("Enviar atualização")');
    await pub.waitForTimeout(800);
    ok("responsável sem nome não envia", (await pub.locator("text=Recebemos suas informações").count()) === 0);

    await pub.fill("#nome_declarante", "Responsavel Ficticio");
    await pub.click('button:has-text("Enviar atualização")');
    await pub.waitForSelector("text=Recebemos suas informações", { timeout: 15000 });
    ok("envio com ciência e nome funciona", true);
    const reg = falha(await admin.from("CienciaPrivacidade").select("*").eq("paciente_id", p1));
    ok("ciência gravada como link/responsável com a versão do texto", reg.length === 1 && reg[0].metodo === "link" && reg[0].declarante === "responsavel" && reg[0].nome_declarante === "Responsavel Ficticio" && reg[0].versao_texto === "2026-12-28", JSON.stringify(reg));
    ok("sem erros de JS no link", erros.length === 0, erros.join("|"));

    const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="email"]', email);
    await page.fill('input[name="senha"]', senha);
    await Promise.all([page.waitForURL((x) => !x.pathname.startsWith("/login"), { timeout: 20000 }), page.click('button[type="submit"]')]);

    await page.goto(`${BASE}/pacientes/${p1}`);
    await page.waitForSelector("text=Privacidade (LGPD)");
    const t1 = await page.locator("main").innerText();
    ok("ficha mostra Ciente, método e declarante", /Ciente/.test(t1) && t1.includes("pelo link do paciente") && t1.includes("responsável legal: Responsavel Ficticio"));

    await page.goto(`${BASE}/pacientes/${p2}`);
    await page.waitForSelector("text=Ciência pendente");
    ok("paciente sem registro aparece pendente", true);
    await page.click("text=Registrar ciência (colhida em sessão)");
    await page.click('button:has-text("Registrar ciência")');
    await page.waitForSelector("text=registrada pela profissional", { timeout: 15000 });
    const t2 = await page.locator("main").innerText();
    ok("registro manual vira Ciente (próprio paciente)", /Ciente/.test(t2) && t2.includes("o próprio paciente"));
    const reg2 = falha(await admin.from("CienciaPrivacidade").select("metodo, registrado_por").eq("paciente_id", p2));
    ok("manual gravado com registrado_por", reg2.length === 1 && reg2[0].metodo === "manual" && reg2[0].registrado_por === userId);
  } finally {
    await browser.close();
    await limpar();
  }
  const falhas = relatorio.filter((r) => !r.ok).length;
  console.log(`\n${relatorio.length - falhas}/${relatorio.length} verificações passaram.`);
  process.exitCode = falhas ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
