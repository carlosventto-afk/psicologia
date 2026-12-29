// Smoke de exportacao, guarda e anonimizacao (usuarios e dados descartaveis e ficticios).
//   BASE=http://localhost:3100 node --env-file=.env.local scripts/smoke-titular-guarda.mjs
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";

const BASE = process.env.BASE ?? "http://localhost:3100";
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const suf = String(Date.now()).slice(-7);
const senha = `Smoke-${suf}-Xy!`;
const emailA = `smoke-guarda-a-${suf}@example.invalid`;
const emailB = `smoke-guarda-b-${suf}@example.invalid`;
const relatorio = [];
const ok = (nome, cond, detalhe = "") => {
  relatorio.push({ nome, ok: Boolean(cond) });
  console.log(`${cond ? "PASS" : "FAIL"} ${nome}${detalhe ? ` — ${detalhe}` : ""}`);
};
const falha = (r) => { if (r.error) throw new Error(r.error.message); return r.data; };
const usuarios = [];

async function criarUsuario(email, n) {
  const u = falha(await admin.auth.admin.createUser({ email, password: senha, email_confirm: true }));
  usuarios.push(u.user.id);
  falha(await admin.from("Usuarios").insert({ id_user: u.user.id, nome: `Smoke Guarda ${n}`, email, contato: 11999990010 + n, role: "psicologo", aprovado: true, plano: "gestao", crp_conferido: false }));
  return u.user.id;
}

async function limpar() {
  try {
    for (const id of usuarios) {
      const pacs = (await admin.from("Paciente").select("id").eq("owner", id)).data?.map((p) => p.id) ?? [];
      if (pacs.length) {
        await admin.from("EventoTitular").delete().in("paciente_id", pacs);
        await admin.from("Sessao").delete().in("paciente", pacs);
        await admin.from("Anamnese").delete().in("paciente", pacs);
      }
      await admin.from("EventoTitular").delete().eq("registrado_por", id);
      await admin.from("ResponsavelFinanceiro").delete().eq("owner", id);
      await admin.from("Paciente").delete().eq("owner", id);
      await admin.from("Lead").delete().in("email", [emailA, emailB]);
      await admin.from("Usuarios").delete().eq("id_user", id);
      for (let i = 0; i < 3; i++) {
        await admin.auth.admin.deleteUser(id);
        const { data } = await admin.auth.admin.getUserById(id);
        if (!data?.user) break;
      }
    }
    console.log("Limpeza concluída.");
  } catch (e) {
    console.error("ERRO NA LIMPEZA — conferir manualmente:", e.message, { usuarios });
  }
}

async function login(browser, email) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  page.on("dialog", (d) => d.accept());
  await page.goto(`${BASE}/login`);
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="senha"]', senha);
  await Promise.all([page.waitForURL((x) => !x.pathname.startsWith("/login"), { timeout: 20000 }), page.click('button[type="submit"]')]);
  return page;
}

async function main() {
  const browser = await chromium.launch();
  try {
    const a = await criarUsuario(emailA, 1);
    const b = await criarUsuario(emailB, 2);
    const mk = async (owner, nome, extra = {}) => falha(await admin.from("Paciente").insert({ owner, nome, ...extra }).select("id").single()).id;
    const p1 = await mk(a, "Paciente Guarda Um", { cpf: "11122233344" });
    const p2 = await mk(a, "Paciente So Anamnese");
    const p3 = await mk(a, "Paciente Vazio");
    const p4 = await mk(a, "Paciente Antigo", { ativo: false, telefone: "11977770000" });
    const pb = await mk(b, "Paciente Do Outro Profissional");
    const hoje = new Date().toISOString().slice(0, 10);
    const velho = new Date(Date.now() - 21 * 365.25 * 86400000).toISOString().slice(0, 10);
    falha(await admin.from("Sessao").insert({ paciente: p1, owner: a, data: hoje, horario: "10:00", valor: 100, anotacoes: "anotacao-sigilosa-smoke" }));
    falha(await admin.from("Anamnese").insert({ paciente: p1, queixa_inicial: "queixa-smoke" }));
    falha(await admin.from("Anamnese").insert({ paciente: p2, queixa_inicial: "queixa-p2" }));
    falha(await admin.from("Sessao").insert({ paciente: p4, owner: a, data: velho, horario: "10:00", valor: 100, anotacoes: "nota-antiga" }));

    const page = await login(browser, emailA);

    const r = await page.request.get(`${BASE}/pacientes/${p1}/exportar/json`);
    const txt = await r.text();
    ok("JSON: 200 como anexo", r.status() === 200 && /attachment/.test(r.headers()["content-disposition"] ?? ""), String(r.status()));
    ok("JSON traz cadastro, sessão e anotação do paciente", txt.includes("Paciente Guarda Um") && txt.includes("anotacao-sigilosa-smoke") && txt.includes("queixa-smoke"));
    ok("JSON sem owner e sem dados de outros pacientes", !txt.includes('"owner"') && !txt.includes("Paciente Vazio") && !txt.includes("Paciente Do Outro"));
    const alheio = await page.request.get(`${BASE}/pacientes/${pb}/exportar/json`);
    ok("exportar paciente de outro profissional dá 404", alheio.status() === 404, String(alheio.status()));

    await page.goto(`${BASE}/pacientes/${p1}/exportar`);
    await page.waitForSelector("text=Dados do paciente: Paciente Guarda Um");
    ok("página imprimível mostra anotação", (await page.locator("main").innerText()).includes("anotacao-sigilosa-smoke"));

    await page.goto(`${BASE}/pacientes/${p1}`);
    await page.waitForSelector("text=Dados e guarda");
    const t1 = await page.locator("main").innerText();
    ok("paciente recente aparece em guarda, sem botão de anonimizar", t1.includes("em guarda de 20 anos") && !t1.includes("Anonimizar paciente"));

    await page.goto(`${BASE}/pacientes/${p3}`);
    await page.waitForSelector("text=Dados e guarda");
    ok("cadastro vazio aparece como excluível", (await page.locator("main").innerText()).includes("pode ser excluído"));

    await page.goto(`${BASE}/pacientes/${p2}`);
    await page.click('button:has-text("Excluir")');
    await page.waitForSelector("text=Não é possível excluir este paciente", { timeout: 15000 });
    ok("paciente só com anamnese não pode ser excluído", (await page.locator("main").innerText()).includes("anamnese"));
    ok("paciente com anamnese continua existindo", falha(await admin.from("Paciente").select("id").eq("id", p2)).length === 1);

    await page.goto(`${BASE}/pacientes/${p4}`);
    await page.waitForSelector("text=Anonimizar paciente");
    await page.click("text=Anonimizar paciente");
    await page.waitForTimeout(2500);
    const p4d = falha(await admin.from("Paciente").select("nome, telefone").eq("id", p4).single());
    ok("anonimização grava nome genérico e limpa telefone", p4d.nome === `Paciente anonimizado #${p4}` && p4d.telefone === null, JSON.stringify(p4d));
    const s4 = falha(await admin.from("Sessao").select("id, anotacoes").eq("paciente", p4));
    ok("sessão mantida e anotação apagada", s4.length === 1 && s4[0].anotacoes === null);

    const ev = falha(await admin.from("EventoTitular").select("tipo, paciente_id").in("paciente_id", [p1, p4]));
    ok("eventos registrados (2 exportações do p1 e 1 anonimização do p4)", ev.filter((e) => e.tipo === "exportacao" && e.paciente_id === p1).length === 2 && ev.filter((e) => e.tipo === "anonimizacao" && e.paciente_id === p4).length === 1, JSON.stringify(ev));
  } finally {
    await browser.close();
    await limpar();
  }
  const falhas = relatorio.filter((r) => !r.ok).length;
  console.log(`\n${relatorio.length - falhas}/${relatorio.length} verificações passaram.`);
  process.exitCode = falhas ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
