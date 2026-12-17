// Smoke test da cobrança única de quem paga e também é paciente (mãe e filho):
// principal na ficha, "gerar todas", separar, desfazer e "Nova cobrança". Usuário e
// dados descartáveis, criados e apagados aqui. Não recebe cobrança nem emite nota.
// Requer a migration 20261216000002. Com o preview standalone no ar, de web/:
//   BASE=http://localhost:3100 node --env-file=.env.local scripts/smoke-cobranca-do-pagador.mjs
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";

const BASE = process.env.BASE ?? "http://localhost:3100";
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const suf = String(Date.now()).slice(-7);
const email = `smoke-pagador-${suf}@example.invalid`;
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
const pac = {};
const sessao = {};
const resp = {}; // responsável "próprio" de cada paciente

async function paciente(chave, extra = {}) {
  pac[chave] = falha(
    await admin.from("Paciente").insert({ owner: userId, nome: `${chave} Smoke`, ...extra }).select("id").single(),
  ).id;
  falha(await admin.from("PacienteResponsavelFinanceiro").delete().eq("paciente", pac[chave]));
  resp[chave] = falha(
    await admin
      .from("ResponsavelFinanceiro")
      .insert({ owner: userId, nome: `${chave} Smoke`, paciente_vinculado: pac[chave] })
      .select("id")
      .single(),
  ).id;
  await vincular(chave, chave);
}
async function vincular(quem, pagador) {
  falha(await admin.from("PacienteResponsavelFinanceiro").insert({ paciente: pac[quem], responsavel: resp[pagador], owner: userId }));
}
async function criarSessao(chave, quem, data, valor, status = "Marcada") {
  sessao[chave] = falha(
    await admin
      .from("Sessao")
      .insert({ owner: userId, paciente: pac[quem], data, horario: "10:00", duracao_min: 50, valor, status, Realizado: false })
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
      for (const tabela of ["Sessao", "PacienteResponsavelFinanceiro", "ResponsavelFinanceiro", "Paciente"]) {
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

const cobrancas = async () =>
  falha(
    await admin
      .from("Cobranca")
      .select("id, situacao, paciente, responsavel_financeiro, valor_total, tipo_documento, emissao_por, periodo_referencia, CobrancaSessao(sessao, ativa)")
      .eq("owner", userId)
      .order("id"),
  );
const abertas = async () => (await cobrancas()).filter((c) => c.situacao === "aberta");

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
    await paciente("Mae", { documento: "recibo" });
    await paciente("Filho", { documento: "nota_fiscal", nota_por_sessao: true });
    await vincular("Filho", "Mae");
    // A sessão mais antiga é a do filho: a cobrança ainda assim fica no nome da mãe.
    await criarSessao("filho1", "Filho", "2026-10-05", 150);
    await criarSessao("mae1", "Mae", "2026-10-12", 200);
    await criarSessao("filho2", "Filho", "2026-11-05", 150);
    await criarSessao("mae2", "Mae", "2026-11-12", 200);
    await criarSessao("filho3", "Filho", "2026-09-05", 150);

    const errosJs = [];
    const contexto = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page = await contexto.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => errosJs.push(e.message));
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="email"]', email);
    await page.fill('input[name="senha"]', senha);
    await Promise.all([page.waitForURL((x) => !x.pathname.startsWith("/login"), { timeout: 20000 }), page.click('button[type="submit"]')]);

    const quadro = page.locator("[data-gerar-todas]");
    const botao = quadro.getByRole("button", { name: /^Gerar \d+ cobrança/ });
    const abrir = async (mes) => {
      await page.goto(`${BASE}/cobrancas/nova?mes=${mes}`, { timeout: 60000 });
      await page.waitForLoadState("networkidle");
    };

    const rotuloDoBotao = async () => (await botao.innerText()).replace(/\s+/g, " ");
    const principalDoFilho = async () =>
      falha(await admin.from("PacienteResponsavelFinanceiro").select("responsavel").eq("paciente", pac.Filho).eq("principal", true)).map(
        (v) => v.responsavel,
      );
    const gerar = async (texto) => {
      await botao.click();
      await quadro.getByText(texto).waitFor({ timeout: 60000 });
      return abertas();
    };
    const desfazer = async (texto) => {
      await quadro.getByRole("button", { name: "Desfazer" }).click();
      await quadro.getByText(texto).waitFor({ timeout: 60000 });
    };

    await cenario("sem principal", async () => {
      await abrir("2026-10");
      ok("só a mãe entra", (await rotuloDoBotao()) === "Gerar 1 cobrança · R$ 200,00", await rotuloDoBotao());
      ok("o filho fica de fora, com o motivo", (await quadro.innerText()).includes("Filho Smoke: mais de um responsável financeiro"));
      await quadro.getByLabel("Quem paga por Filho Smoke?").selectOption(String(resp.Mae));
      ok("escolher a mãe junta os dois", (await rotuloDoBotao()) === "Gerar 1 cobrança · R$ 350,00", await rotuloDoBotao());
      await quadro.getByLabel("Guardar como principal").check();
      const [c, ...resto] = await gerar("1 cobrança criada");
      ok("uma cobrança só, com as duas sessões", resto.length === 0 && c.CobrancaSessao.length === 2 && Number(c.valor_total) === 350);
      ok("no nome da mãe, com ela pagando", c.paciente === pac.Mae && c.responsavel_financeiro === resp.Mae);
      ok("documento da mãe", c.tipo_documento === "recibo", c.tipo_documento);
      ok("a escolha ficou guardada", String(await principalDoFilho()) === String(resp.Mae));
      await desfazer("1 cobrança desfeita");
      ok("desfazer solta as sessões dos dois", (await abertas()).length === 0);
    });

    await cenario("com principal guardado", async () => {
      await abrir("2026-10");
      ok("já vem junta, sem perguntar", (await rotuloDoBotao()) === "Gerar 1 cobrança · R$ 350,00", await rotuloDoBotao());
      await quadro.getByLabel("Uma por paciente").check();
      ok("dá para separar", (await rotuloDoBotao()) === "Gerar 2 cobranças · R$ 350,00", await rotuloDoBotao());
      const lista = await gerar("2 cobranças criadas");
      ok("separadas: as duas com a mãe pagando e o documento dela",
        lista.length === 2 && lista.every((c) => c.responsavel_financeiro === resp.Mae && c.tipo_documento === "recibo"));
      await desfazer("2 cobranças desfeitas");
    });

    await cenario("só o filho teve sessão", async () => {
      await abrir("2026-09");
      const [c] = await gerar("1 cobrança criada");
      ok("no nome do filho, com a mãe pagando e o documento dela",
        c.paciente === pac.Filho && c.responsavel_financeiro === resp.Mae && c.tipo_documento === "recibo");
      await desfazer("1 cobrança desfeita");
    });

    await cenario("nova cobrança", async () => {
      await abrir("2026-11");
      for (const nome of ["Mae", "Filho"]) {
        await page.getByLabel(`Incluir ${nome} Smoke`).check();
        await page.locator("div.card", { has: page.getByLabel(`Incluir ${nome} Smoke`) }).getByRole("button", { name: "Ver sessões" }).click();
      }
      for (const caixa of await page.locator(".divide-y input[type=checkbox]").all()) await caixa.check();
      ok("já vem em Sim, juntar", await page.getByLabel("Sim, juntar", { exact: false }).isChecked());
      const doc = page.getByLabel("Documento da cobrança");
      ok("documento da mãe no grupo", (await doc.inputValue()) === "recibo");
      await doc.selectOption("nota_fiscal");
      await page.getByRole("button", { name: "Criar 1 cobrança" }).click();
      await page.getByText("reunindo vários pacientes").waitFor({ timeout: 60000 });
      const [c] = await abertas();
      ok("o documento trocado na tela vale", c.tipo_documento === "nota_fiscal" && c.emissao_por === "cobranca", `${c.tipo_documento}/${c.emissao_por}`);
      ok("no nome da mãe, com as duas sessões", c.paciente === pac.Mae && c.CobrancaSessao.length === 2);
      await page.goto(`${BASE}/cobrancas/${c.id}`);
      ok("a tela da cobrança mostra os dois", /Mae Smoke \+ Filho Smoke/.test(await page.locator("body").innerText()));
    });

    await cenario("ficha do paciente", async () => {
      await page.goto(`${BASE}/pacientes/${pac.Filho}`);
      await page.getByRole("button", { name: "Remover principal" }).click();
      await page.getByRole("button", { name: "Remover principal" }).waitFor({ state: "detached" });
      ok("remover principal", (await principalDoFilho()).length === 0);
      await page.locator("div.card", { hasText: "Mae Smoke" }).getByRole("button", { name: "Tornar principal" }).click();
      await page.getByText("· Principal").waitFor();
      ok("tornar principal", String(await principalDoFilho()) === String(resp.Mae));
    });

    await cenario("no celular", async () => {
      await page.setViewportSize({ width: 375, height: 800 });
      for (const caminho of ["/cobrancas/nova?mes=2026-10", `/pacientes/${pac.Filho}`]) {
        await page.goto(`${BASE}${caminho}`);
        await page.waitForLoadState("networkidle");
        const sobra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        ok(`sem rolagem lateral em ${caminho.split("?")[0].replace(/\d+/, "<id>")}`, sobra <= 0, String(sobra));
      }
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
