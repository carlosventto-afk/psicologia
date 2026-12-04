// Smoke test do campo "Ir para" da Agenda: escolher no calendário navega na
// hora, digitar só navega ao confirmar, e as visões se mantêm.
// Usuário e dados descartáveis, criados e apagados aqui.
// Rodar com o preview standalone no ar, de dentro de web/:
//   BASE=http://localhost:3100 node --env-file=.env.local scripts/smoke-agenda-ir-para-data.mjs
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";

const BASE = process.env.BASE ?? "http://localhost:3100";
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const suf = String(Date.now()).slice(-7);
const email = `smoke-irdata-${suf}@example.invalid`;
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
    const paciente = falha(
      await admin.from("Paciente").insert({ owner: userId, nome: "Paciente Distante", valor_sessao: 100 }).select("id").single(),
    ).id;
    falha(
      await admin.from("Sessao").insert({
        owner: userId, paciente, data: "2027-03-15", horario: "10:00", duracao_min: 50,
        tipo_sessao: "Semanal", valor: 100, status: "Marcada", Realizado: false,
      }),
    );

    const contexto = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: "pt-BR" });
    const page = await contexto.newPage();
    page.setDefaultTimeout(8000);
    const errosJs = [];
    page.on("pageerror", (e) => errosJs.push(e.message));

    await page.goto(`${BASE}/login`);
    await page.fill('input[name="email"]', email);
    await page.fill('input[name="senha"]', senha);
    await Promise.all([page.waitForURL((x) => !x.pathname.startsWith("/login"), { timeout: 20000 }), page.click('button[type="submit"]')]);

    const campo = page.getByLabel("Ir para");
    const abrir = async (visao, data) => {
      await page.goto(`${BASE}/agenda?visao=${visao}&data=${data}`, { timeout: 60000 });
      await page.waitForLoadState("networkidle");
    };
    const naData = (visao, data) => page.waitForURL(`${BASE}/agenda?visao=${visao}&data=${data}`, { timeout: 30000 });

    await cenario("visão Dia, escolhendo no calendário", async () => {
      await abrir("dia", "2026-12-03");
      ok("o campo mostra a data da tela", (await campo.inputValue()) === "2026-12-03");
      await campo.fill("2027-03-15"); // mesmo efeito de clicar num dia: muda o valor sem teclado
      await naData("dia", "2027-03-15");
      await page.getByText("Paciente Distante").waitFor();
      ok("vai direto para o dia escolhido e mostra a sessão dele", true);
    });

    await cenario("setas depois do salto", async () => {
      await abrir("dia", "2027-03-15");
      await page.getByRole("link", { name: "Próximo período" }).click();
      await naData("dia", "2027-03-16");
      await page.waitForFunction(() => document.querySelector('input[type="date"]')?.value === "2027-03-16");
      ok("o campo acompanha a navegação pelas setas", true);
    });

    for (const visao of ["semana", "mes"]) {
      await cenario(`visão ${visao}`, async () => {
        await abrir(visao, "2026-12-03");
        await campo.fill("2027-03-15");
        await naData(visao, "2027-03-15");
        ok(`mantém a visão ${visao}`, true);
      });
    }

    await cenario("digitando e apertando Enter", async () => {
      await abrir("dia", "2026-12-03");
      await campo.focus();
      await page.keyboard.type("1503202", { delay: 60 });
      await page.waitForTimeout(1500);
      ok("não sai da tela no meio da digitação", page.url().endsWith("data=2026-12-03"), page.url().split("?")[1]);
      await page.keyboard.type("7", { delay: 60 });
      await page.keyboard.press("Enter");
      await naData("dia", "2027-03-15");
      ok("Enter leva à data digitada", true);
    });

    await cenario("digitando e saindo do campo", async () => {
      await abrir("dia", "2026-12-03");
      await campo.focus();
      await page.keyboard.type("15032027", { delay: 60 });
      await page.getByRole("heading", { name: "Agenda" }).click();
      await naData("dia", "2027-03-15");
      ok("sair do campo também leva à data digitada", true);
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
