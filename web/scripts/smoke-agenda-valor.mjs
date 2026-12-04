// Smoke test do valor de cada atendimento na Agenda (visões Dia e Semana).
// Usuário e dados descartáveis, criados e apagados aqui.
// Rodar com o preview standalone no ar, de dentro de web/:
//   BASE=http://localhost:3100 node --env-file=.env.local scripts/smoke-agenda-valor.mjs
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";

const BASE = process.env.BASE ?? "http://localhost:3100";
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const suf = String(Date.now()).slice(-7);
const email = `smoke-valor-${suf}@example.invalid`;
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

// Quinta-feira fixa; o nome comprido e o valor de quatro dígitos testam o aperto.
const DIA = "2027-03-18";
const SESSOES = [
  { nome: "Paciente Um", horario: "09:00", valor: 180, esperado: "R$ 180,00", status: "Marcada" },
  { nome: "Paciente Dois de Nome Bem Comprido", horario: "10:00", valor: 1250.5, esperado: "R$ 1.250,50", status: "Marcada" },
  { nome: "Paciente Cancelado", horario: "11:00", valor: 99, esperado: "R$ 99,00", status: "Cancelada" },
];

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
    for (const s of SESSOES) {
      const paciente = falha(
        await admin.from("Paciente").insert({ owner: userId, nome: s.nome, valor_sessao: s.valor }).select("id").single(),
      ).id;
      falha(
        await admin.from("Sessao").insert({
          owner: userId, paciente, data: DIA, horario: s.horario, duracao_min: 50,
          tipo_sessao: "Semanal", valor: s.valor, status: s.status, Realizado: false,
        }),
      );
    }

    const errosJs = [];
    const entrar = async (largura) => {
      const page = await (await browser.newContext({ viewport: { width: largura, height: 900 } })).newPage();
      page.setDefaultTimeout(8000);
      page.on("pageerror", (e) => errosJs.push(e.message));
      await page.goto(`${BASE}/login`);
      await page.fill('input[name="email"]', email);
      await page.fill('input[name="senha"]', senha);
      await Promise.all([page.waitForURL((x) => !x.pathname.startsWith("/login"), { timeout: 20000 }), page.click('button[type="submit"]')]);
      return page;
    };
    const abrir = async (page, visao) => {
      await page.goto(`${BASE}/agenda?visao=${visao}&data=${DIA}`, { timeout: 60000 });
      await page.waitForLoadState("networkidle");
    };
    const sobraLateral = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

    const computador = await entrar(1366);

    await cenario("visão Dia", async () => {
      await abrir(computador, "dia");
      for (const s of SESSOES) {
        const texto = await computador.locator(".card", { hasText: s.nome }).innerText();
        ok(`Dia mostra ${s.esperado}`, texto.includes(s.esperado));
      }
      const riscado = await computador
        .locator(".card", { hasText: "Paciente Cancelado" })
        .getByText("R$ 99,00")
        .evaluate((el) => getComputedStyle(el).textDecorationLine);
      ok("na cancelada o valor aparece riscado", riscado === "line-through", riscado);
    });

    await cenario("visão Semana no computador", async () => {
      await abrir(computador, "semana");
      for (const s of SESSOES) {
        const cartao = computador.locator("[data-grade] a", { hasText: s.nome });
        ok(`Semana mostra ${s.esperado}`, (await cartao.innerText()).includes(s.esperado));
      }
      const aperto = await computador
        .locator("[data-grade] a", { hasText: "Nome Bem Comprido" })
        .evaluate((el) => {
          const [hora, valor] = el.firstElementChild.children;
          return {
            mesmaLinha: Math.abs(hora.getBoundingClientRect().top - valor.getBoundingClientRect().top) < 6,
            cabe: valor.getBoundingClientRect().right <= el.getBoundingClientRect().right,
          };
        });
      ok("valor na linha do horário, dentro do cartão", aperto.mesmaLinha && aperto.cabe, JSON.stringify(aperto));
    });

    await cenario("no celular", async () => {
      const celular = await entrar(375);
      await abrir(celular, "semana");
      const texto = await celular.locator("[data-lista] a", { hasText: "Paciente Um" }).innerText();
      ok("lista da semana mostra o valor", texto.includes("R$ 180,00"));
      ok("Semana sem rolagem lateral", (await sobraLateral(celular)) <= 0);
      await abrir(celular, "dia");
      ok("Dia mostra o valor", (await celular.locator(".card", { hasText: "Paciente Um" }).innerText()).includes("R$ 180,00"));
      ok("Dia sem rolagem lateral", (await sobraLateral(celular)) <= 0);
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
