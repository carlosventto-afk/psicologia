// Smoke test da competência lembrada (barra "Competência"): o mês escolhido numa
// tela fica no cookie `mes_trabalho` e filtra Cobranças, Nova cobrança e as
// abas/o recebimento do paciente. Usuário e dados descartáveis, criados e
// apagados aqui.
// Rodar com o preview standalone no ar, de dentro de web/:
//   BASE=http://localhost:3100 node --env-file=.env.local scripts/smoke-competencia-lembrada.mjs
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";
import { mesAnterior, valorMes } from "../lib/cobranca.js";

const BASE = process.env.BASE ?? "http://localhost:3100";
const semSessao = { auth: { persistSession: false } };
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, semSessao);
const suf = String(Date.now()).slice(-7);
const email = `smoke-competencia-${suf}@example.invalid`;
const senha = `Smoke-${suf}-Xy!`;
const relatorio = [];
const ok = (nome, cond, detalhe = "") => {
  relatorio.push({ nome, ok: Boolean(cond) });
  // O detalhe só aparece quando ajuda: em falha, ou se for curto.
  const mostrar = detalhe && (!cond || detalhe.length <= 80);
  console.log(`${cond ? "PASS" : "FAIL"} ${nome}${mostrar ? ` — ${detalhe}` : ""}`);
};
const falha = (r) => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};

let userId = null;
const pac = {};

async function paciente(nome) {
  pac[nome] = falha(
    await admin.from("Paciente").insert({ owner: userId, nome: `${nome} Smoke`, documento: "recibo" }).select("id").single(),
  ).id;
  falha(await admin.from("PacienteResponsavelFinanceiro").delete().eq("paciente", pac[nome]));
}
async function responsavel(nome, quem, vinculado = false) {
  const id = falha(
    await admin
      .from("ResponsavelFinanceiro")
      .insert({ owner: userId, nome, paciente_vinculado: vinculado ? pac[quem] : null })
      .select("id")
      .single(),
  ).id;
  falha(await admin.from("PacienteResponsavelFinanceiro").insert({ paciente: pac[quem], responsavel: id, owner: userId }));
  return id;
}
async function sessao(quem, data, valor, realizada = false) {
  return falha(
    await admin
      .from("Sessao")
      .insert({
        owner: userId, paciente: pac[quem], data, horario: "10:00", duracao_min: 50, valor,
        status: realizada ? "Realizada" : "Marcada", Realizado: realizada,
      })
      .select("id")
      .single(),
  ).id;
}

async function limpar() {
  try {
    if (userId) {
      const { data: cobs } = await admin.from("Cobranca").select("id").eq("owner", userId);
      const ids = (cobs ?? []).map((c) => c.id);
      if (ids.length) {
        await admin.from("CobrancaSessao").delete().in("cobranca", ids);
        await admin.from("Cobranca").delete().in("id", ids);
      }
      for (const tabela of [
        "RecebimentoSessao", "Recebimento", "LancamentoFinanceiro", "ContaFinanceira",
        "Sessao", "PacienteResponsavelFinanceiro", "ResponsavelFinanceiro", "Paciente",
      ]) {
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

// Espera uma condição que depende do servidor ter renderizado de novo.
async function ate(fn, ms = 10000) {
  const limite = Date.now() + ms;
  for (;;) {
    try {
      if (await fn()) return true;
    } catch {
      // a página pode estar trocando; tenta de novo
    }
    if (Date.now() > limite) return false;
    await new Promise((r) => setTimeout(r, 150));
  }
}

async function main() {
  const browser = await chromium.launch();
  try {
    userId = falha(await admin.auth.admin.createUser({ email, password: senha, email_confirm: true })).user.id;
    falha(
      await admin.from("Usuarios").insert({
        id_user: userId, nome: "Smoke Profissional", email, contato: 11999990009,
        role: "psicologo", aprovado: true, plano: "gestao", crp_conferido: false,
        chave_pix: "pix-ficticio@example.invalid",
      }),
    );
    for (const nome of ["Alfa", "Beta"]) await paciente(nome);
    const respAlfa = await responsavel("Alfa Smoke", "Alfa", true);
    const respBeta = await responsavel("Responsavel Beta", "Beta");

    // As cobranças são criadas pela mesma função do banco que a tela usa.
    const usuario = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, semSessao);
    falha(await usuario.auth.signInWithPassword({ email, password: senha }));
    const cobrar = async (quem, sessoes, resp, mes) =>
      Number(
        falha(
          await usuario.rpc("criar_cobranca", {
            p_paciente: pac[quem], p_sessoes: sessoes, p_tipo_documento: "recibo",
            p_periodo: `${mes}-01`, p_responsavel: resp, p_emissao_por: null,
          }),
        ),
      );
    await cobrar("Alfa", [await sessao("Alfa", "2026-10-05", 100), await sessao("Alfa", "2026-10-12", 150.5)], respAlfa, "2026-10");
    await cobrar("Alfa", [await sessao("Alfa", "2026-11-03", 60)], respAlfa, "2026-11");
    await cobrar("Beta", [await sessao("Beta", "2026-10-06", 80)], respBeta, "2026-10");
    // Sem cobrança: caem fora de outubro.
    await sessao("Alfa", "2026-11-30", 70);
    await sessao("Alfa", "2026-12-01", 80, true);

    const errosJs = [];
    const contexto = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page = await contexto.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => errosJs.push(e.message));
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="email"]', email);
    await page.fill('input[name="senha"]', senha);
    await Promise.all([page.waitForURL((x) => !x.pathname.startsWith("/login"), { timeout: 20000 }), page.click('button[type="submit"]')]);

    const abrir = async (caminho) => {
      await page.goto(`${BASE}${caminho}`, { timeout: 60000 });
      await page.waitForLoadState("networkidle");
    };
    const barra = page.locator('input[aria-label="Competência"]');
    const verTodos = page.getByRole("button", { name: "Ver todos" });
    const texto = async () => (await page.locator("main").innerText()).replaceAll("\r", "");
    const cobrancasNaLista = () => page.locator('a.truncate[href^="/cobrancas/"]').count();
    const cookieMes = async () => (await contexto.cookies()).find((c) => c.name === "mes_trabalho")?.value ?? null;
    // Escolhe o mês na barra e espera o servidor responder (a Server Action é um POST).
    const escolherMes = async (mes) => {
      await Promise.all([page.waitForResponse((r) => r.request().method() === "POST"), barra.fill(mes)]);
      await page.waitForLoadState("networkidle");
    };
    // Começa o cenário sem competência lembrada (o cookie vem do cenário anterior).
    const semCompetencia = async (caminho) => {
      await abrir(caminho);
      if ((await verTodos.count()) === 1) {
        await Promise.all([page.waitForResponse((r) => r.request().method() === "POST"), verTodos.click()]);
        await page.waitForLoadState("networkidle");
      }
    };
    const sessoesDaAba = async () => ((await texto()).match(/\d{4}-\d{2}-\d{2} \(/g) ?? []).length;

    const alfaId = pac.Alfa;

    await cenario("sem competência lembrada", async () => {
      await abrir("/cobrancas");
      ok("lista as 3 cobranças", (await cobrancasNaLista()) === 3, String(await cobrancasNaLista()));
      ok("não mostra \"Ver todos\" nem grava cookie", (await verTodos.count()) === 0 && (await cookieMes()) === null);
    });

    await cenario("escolher o mês em Cobranças", async () => {
      await escolherMes("2026-10");
      ok("grava o cookie com o mês", (await cookieMes()) === "2026-10", String(await cookieMes()));
      ok("lista só as 2 de outubro", await ate(async () => (await cobrancasNaLista()) === 2), String(await cobrancasNaLista()));
      ok("mostra o resumo do mês", (await texto()).includes("2 cobranças em Outubro/2026"), await texto());
      ok("a URL fica sem mes", !new URL(page.url()).searchParams.has("mes"), page.url());
    });

    await cenario("aba Sessões do paciente", async () => {
      await abrir(`/pacientes/${alfaId}?aba=sessoes`);
      ok("só as 2 sessões de outubro", (await sessoesDaAba()) === 2, String(await sessoesDaAba()));
      ok("resumo com o total", (await texto()).includes("2 sessões em Outubro/2026 (5 no total)"), await texto());
    });

    await cenario("Receber sessões do paciente", async () => {
      await abrir(`/pacientes/${alfaId}/receber`);
      const caixas = await page.locator('input[name="sessao_id"]').count();
      ok("só as 2 sessões de outubro", caixas === 2, String(caixas));
    });

    await cenario("aba Cobranças do paciente", async () => {
      await abrir(`/pacientes/${alfaId}?aba=cobrancas`);
      ok("1 cobrança do paciente em outubro", (await page.getByRole("link", { name: "Ver", exact: true }).count()) === 1);
      const t = await texto();
      ok("\"Sessões sem cobrança\" sem as de 30/11 e 01/12", !t.includes("30/11/2026") && !t.includes("01/12/2026"), t);
      ok("avisa que é o filtro", t.includes("Nenhuma sessão sem cobrança em Outubro/2026"), t);
    });

    await cenario("Nova cobrança", async () => {
      await abrir("/cobrancas/nova");
      ok("abre no mês lembrado", (await barra.inputValue()) === "2026-10", await barra.inputValue());
      ok("não oferece \"Ver todos\"", (await verTodos.count()) === 0);
    });

    await cenario("mês na URL vence o cookie", async () => {
      await abrir("/cobrancas?mes=2026-11");
      ok("lista a cobrança de novembro", (await cobrancasNaLista()) === 1, String(await cobrancasNaLista()));
      ok("o cookie continua em outubro", (await cookieMes()) === "2026-10");
      await abrir("/cobrancas");
      ok("sem parâmetro volta a outubro", (await cobrancasNaLista()) === 2);
      await abrir("/cobrancas?mes=2026-11");
      await escolherMes("2026-10");
      // O router troca a URL depois da Server Action; espera em vez de olhar uma vez.
      const semMes = await ate(async () => !new URL(page.url()).searchParams.has("mes"));
      ok("trocar na barra tira o mes da URL", semMes, page.url());
      ok("e a lista passa a valer o mês da barra", await ate(async () => (await cobrancasNaLista()) === 2), String(await cobrancasNaLista()));
      await abrir("/cobrancas?mes=lixo");
      ok("mês inválido na URL usa o cookie", (await cobrancasNaLista()) === 2);
    });

    await cenario("mês sem itens", async () => {
      await abrir(`/pacientes/${alfaId}?aba=sessoes`);
      await escolherMes("2026-09");
      ok("diz que é o filtro, não que não há sessões",
        await ate(async () => (await texto()).includes("Nenhuma sessão em Setembro/2026")) && !(await texto()).includes("Nenhuma sessão registrada"),
        await texto());
      ok("oferece \"Ver todos\"", (await verTodos.count()) === 1);
    });

    await cenario("Ver todos", async () => {
      await Promise.all([page.waitForResponse((r) => r.request().method() === "POST"), verTodos.click()]);
      await page.waitForLoadState("networkidle");
      ok("apaga o cookie", (await cookieMes()) === null, String(await cookieMes()));
      ok("a aba volta a listar as 5 sessões", await ate(async () => (await sessoesDaAba()) === 5), String(await sessoesDaAba()));
      await abrir("/cobrancas");
      ok("Cobranças volta a listar as 3", (await cobrancasNaLista()) === 3);
      await abrir("/cobrancas/nova");
      const esperado = valorMes(mesAnterior());
      ok("Nova cobrança volta ao mês anterior", (await barra.inputValue()) === esperado, `${await barra.inputValue()} vs ${esperado}`);
    });

    // Formulários guardam estado (seleção, marcadas por padrão); trocar o mês tem de
    // recomeçá-los, senão sobram ids de sessões que saíram da lista.
    await cenario("receber: trocar o mês limpa a seleção", async () => {
      await abrir(`/pacientes/${alfaId}/receber`);
      ok("sem mês, as 5 sessões em aberto", (await page.locator('input[name="sessao_id"]').count()) === 5);
      await page.locator('input[name="sessao_id"]').first().check();
      ok("a seleção aparece no total", (await texto()).includes("Total selecionado"));
      await escolherMes("2026-11");
      await ate(async () => (await page.locator('input[name="sessao_id"]').count()) === 2);
      ok("a seleção de outro mês some", !(await texto()).includes("Total selecionado"), await texto());
    });

    await cenario("cobranças do paciente: trocar o mês remarca as realizadas", async () => {
      await semCompetencia(`/pacientes/${alfaId}?aba=cobrancas`);
      await escolherMes("2026-11");
      await ate(async () => (await texto()).includes("30/11/2026"));
      await escolherMes("2026-12");
      const realizada = page.locator("label", { hasText: "01/12/2026" }).locator('input[type="checkbox"]');
      ok("a realizada de dezembro vem marcada", (await ate(async () => (await realizada.count()) === 1)) && (await realizada.isChecked()));
    });

    await cenario("Filtrar mantém o mês vindo de um link", async () => {
      await abrir("/cobrancas");
      await escolherMes("2026-10");
      await abrir("/cobrancas?mes=2026-11");
      await page.selectOption('select[name="situacao"]', "aberta");
      await page.getByRole("button", { name: "Filtrar" }).click();
      await page.waitForLoadState("networkidle");
      ok("a URL continua com o mês do link", new URL(page.url()).searchParams.get("mes") === "2026-11", page.url());
      ok("lista só a cobrança de novembro", (await cobrancasNaLista()) === 1, String(await cobrancasNaLista()));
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
