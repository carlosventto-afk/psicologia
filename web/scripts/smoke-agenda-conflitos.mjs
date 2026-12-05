// Smoke test do botão "Conflitos" da Agenda: atendimentos sobrepostos de hoje em
// diante, agrupados pela combinação que se repete, inclusive além das primeiras
// 1000 sessões. Usuário e dados descartáveis, criados e apagados aqui.
// Rodar com o preview standalone no ar, de dentro de web/:
//   BASE=http://localhost:3100 node --env-file=.env.local scripts/smoke-agenda-conflitos.mjs
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";
import { hojeISO } from "../lib/periodo-agenda.js";

const BASE = process.env.BASE ?? "http://localhost:3100";
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const suf = String(Date.now()).slice(-7);
const email = `smoke-conflito-${suf}@example.invalid`;
const senha = `Smoke-${suf}-Xy!`;
const relatorio = [];
const ok = (nome, cond, detalhe = "") => {
  relatorio.push({ nome, ok: Boolean(cond) });
  console.log(`${cond ? "PASS" : "FAIL"} ${nome}${detalhe ? ` — ${detalhe}` : ""}`);
};
const falha = (r) => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};

const HOJE = hojeISO(); // o mesmo dia que o app considera
const daqui = (dias) => new Date(new Date(`${HOJE}T00:00:00Z`).getTime() + dias * 86400000).toISOString().slice(0, 10);

let userId = null;

async function limpar() {
  try {
    if (userId) {
      for (const tabela of ["Sessao", "Paciente"]) {
        const { error } = await admin.from(tabela).delete().eq("owner", userId);
        if (error) console.error(`ERRO NA LIMPEZA de ${tabela}: ${error.message}`);
      }
      await admin.from("Lead").delete().eq("email", email);
      const { error } = await admin.from("Usuarios").delete().eq("id_user", userId);
      if (error) console.error(`ERRO NA LIMPEZA de Usuarios: ${error.message}`);
      let existe = true;
      for (let i = 0; i < 3 && existe; i++) {
        await admin.auth.admin.deleteUser(userId);
        const { data } = await admin.auth.admin.getUserById(userId);
        existe = Boolean(data?.user);
      }
      if (existe) console.error("ERRO NA LIMPEZA — usuário de teste continua no auth:", userId);
    }
    console.log("Limpeza concluída.");
  } catch (e) {
    console.error("ERRO NA LIMPEZA — conferir manualmente:", e.message, { userId });
  }
}

// Um cenário que quebra não impede os seguintes.
async function cenario(nome, fn) {
  try {
    await fn();
  } catch (e) {
    ok(`${nome}: cenário completo`, false, e.message.split("\n")[0]);
  }
}

async function main() {
  const browser = await chromium.launch();
  try {
    userId = falha(await admin.auth.admin.createUser({ email, password: senha, email_confirm: true })).user.id;
    falha(
      await admin.from("Usuarios").insert({
        id_user: userId, nome: "Smoke Profissional", email, contato: 11999990005,
        role: "psicologo", aprovado: true, plano: "gestao", crp_conferido: false,
      }),
    );
    const paciente = {};
    for (const letra of ["Alfa", "Beta", "Gama", "Delta", "Eco", "Longe", "Distante"]) {
      paciente[letra] = falha(
        await admin.from("Paciente").insert({ owner: userId, nome: `Paciente ${letra}`, valor_sessao: 100 }).select("id").single(),
      ).id;
    }
    const linha = (letra, dias, horario, status = "Marcada") => ({
      owner: userId, paciente: paciente[letra], data: daqui(dias), horario, duracao_min: 50,
      tipo_sessao: "Semanal", valor: 100, status, Realizado: false,
    });

    const errosJs = [];
    const contexto = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page = await contexto.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => errosJs.push(e.message));
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="email"]', email);
    await page.fill('input[name="senha"]', senha);
    await Promise.all([page.waitForURL((x) => !x.pathname.startsWith("/login"), { timeout: 20000 }), page.click('button[type="submit"]')]);

    const grupos = () => page.locator("[data-conflito]");
    const doPaciente = (letra) => grupos().filter({ hasText: `Paciente ${letra}` });
    const abrirConflitos = async () => {
      await page.goto(`${BASE}/agenda`, { timeout: 60000 });
      await page.getByRole("link", { name: "Conflitos" }).click();
      await page.waitForURL(/\/agenda\/conflitos$/, { timeout: 60000 });
      await page.getByRole("heading", { name: "Atendimentos em conflito" }).waitFor({ timeout: 60000 });
    };

    // Texto do botão na Agenda, sem espaços ("Conflitos" ou "Conflitos3").
    const rotuloDoBotao = async () => {
      await page.goto(`${BASE}/agenda`, { timeout: 60000 });
      await page.waitForLoadState("networkidle");
      return (await page.getByRole("link", { name: /^Conflitos/ }).innerText()).replace(/\s+/g, "");
    };

    await cenario("sem conflitos", async () => {
      const rotulo = await rotuloDoBotao();
      ok("sem conflito o botão não mostra número", rotulo === "Conflitos", rotulo);
      await abrirConflitos();
      ok("o botão da Agenda abre a lista", true);
      ok("avisa quando não há conflito", await page.getByText("Nenhum horário em conflito de hoje em diante.").isVisible());
    });

    falha(
      await admin.from("Sessao").insert([
        // Mesma combinação em duas semanas seguidas.
        linha("Alfa", 7, "09:00"), linha("Beta", 7, "09:00"),
        linha("Alfa", 14, "09:00"), linha("Beta", 14, "09:00"),
        // Sobreposição parcial.
        linha("Gama", 8, "10:00"), linha("Delta", 8, "10:30"),
        // Sem conflito: um começa quando o outro termina; o outro está cancelado.
        linha("Gama", 9, "11:00"), linha("Delta", 9, "11:50"),
        linha("Gama", 10, "15:00"), linha("Delta", 10, "15:00", "Cancelada"),
        // Mesmo paciente duas vezes.
        linha("Eco", 11, "14:00"), linha("Eco", 11, "14:00"),
        // Conflito que já passou.
        linha("Gama", -7, "16:00"), linha("Delta", -7, "16:00"),
      ]),
    );

    await cenario("com conflitos", async () => {
      const rotulo = await rotuloDoBotao();
      ok("o botão mostra a quantidade de combinações", rotulo === "Conflitos3", rotulo);
      await abrirConflitos();
      const total = await grupos().count();
      ok("três combinações: a semanal, a parcial e a repetida", total === 3, `grupos: ${total}`);
      const semanal = await doPaciente("Alfa").innerText();
      ok("a semanal junta as duas datas num grupo", semanal.includes("Paciente Beta") && semanal.includes("2 datas"));
      const parcial = await doPaciente("Gama").innerText();
      ok("a parcial mostra os dois intervalos", parcial.includes("10:00–10:50") && parcial.includes("10:30–11:20"));
      ok("o mesmo paciente é avisado", (await doPaciente("Eco").innerText()).includes("Mesmo paciente"));
      ok("o que já passou não aparece", !(await page.locator("main").innerText()).includes("16:00"));
      const data = daqui(14);
      await doPaciente("Alfa").getByRole("link", { name: `${data.slice(8)}/${data.slice(5, 7)}` }).click();
      await page.waitForURL(`${BASE}/agenda?visao=dia&data=${data}`, { timeout: 60000 });
      ok("a data leva ao dia na Agenda", true);
    });

    await cenario("além de 1000 sessões", async () => {
      // 100 dias com 10 horários distintos, sem sobreposição, antes de um conflito distante.
      const enchimento = [];
      for (let d = 20; d < 120; d++) {
        for (let h = 7; h < 17; h++) enchimento.push(linha("Longe", d, `${String(h).padStart(2, "0")}:00`));
      }
      falha(await admin.from("Sessao").insert(enchimento));
      falha(await admin.from("Sessao").insert([linha("Distante", 200, "09:00"), linha("Longe", 200, "09:00")]));
      const rotulo = await rotuloDoBotao();
      ok("a contagem do botão também passa da milésima sessão", rotulo === "Conflitos4", rotulo);
      await abrirConflitos();
      ok("acha o conflito que vem depois da milésima sessão", (await doPaciente("Distante").count()) === 1);
    });

    await cenario("no celular", async () => {
      await page.setViewportSize({ width: 375, height: 800 });
      await abrirConflitos();
      const sobra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      ok("sem rolagem lateral", sobra <= 0, String(sobra));
    });

    ok("nenhum erro de JavaScript na página", errosJs.length === 0, errosJs.join(" | "));
  } finally {
    await browser.close();
    await limpar();
  }
  const falhas = relatorio.filter((r) => !r.ok).length;
  console.log(`\n${relatorio.length - falhas}/${relatorio.length} verificações passaram.`);
  process.exitCode = falhas ? 1 : 0;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
