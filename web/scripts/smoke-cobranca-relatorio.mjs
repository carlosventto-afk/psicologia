// Smoke test do relatório de cobranças em aberto (/cobrancas/relatorio): a
// mensagem de cada cobrança, o total geral, os filtros, o TXT e a impressão.
// Usuário e dados descartáveis, criados e apagados aqui.
// Rodar com o preview standalone no ar, de dentro de web/:
//   BASE=http://localhost:3100 node --env-file=.env.local scripts/smoke-cobranca-relatorio.mjs
import { mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";

const BASE = process.env.BASE ?? "http://localhost:3100";
const semSessao = { auth: { persistSession: false } };
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, semSessao);
const suf = String(Date.now()).slice(-7);
const email = `smoke-relatorio-${suf}@example.invalid`;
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
const normal = (texto) => texto.replaceAll("\r", "").replaceAll(String.fromCharCode(0xa0), " ");

let userId = null;
const pac = {};

async function paciente(nome) {
  pac[nome] = falha(
    await admin.from("Paciente").insert({ owner: userId, nome: `${nome} Smoke`, documento: "recibo" }).select("id").single(),
  ).id;
  falha(await admin.from("PacienteResponsavelFinanceiro").delete().eq("paciente", pac[nome]));
}
async function responsavel(nome, pacientes, vinculado = null) {
  const id = falha(
    await admin
      .from("ResponsavelFinanceiro")
      .insert({ owner: userId, nome, paciente_vinculado: vinculado ? pac[vinculado] : null })
      .select("id")
      .single(),
  ).id;
  for (const p of pacientes) {
    falha(await admin.from("PacienteResponsavelFinanceiro").insert({ paciente: pac[p], responsavel: id, owner: userId }));
  }
  return id;
}
async function sessao(quem, data, valor) {
  return falha(
    await admin
      .from("Sessao")
      .insert({ owner: userId, paciente: pac[quem], data, horario: "10:00", duracao_min: 50, valor, status: "Marcada", Realizado: false })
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

async function main() {
  const browser = await chromium.launch();
  try {
    userId = falha(await admin.auth.admin.createUser({ email, password: senha, email_confirm: true })).user.id;
    falha(
      await admin.from("Usuarios").insert({
        id_user: userId, nome: "Smoke Profissional", email, contato: 11999990008,
        role: "psicologo", aprovado: true, plano: "gestao", crp_conferido: false,
        chave_pix: "pix-ficticio@example.invalid",
      }),
    );
    for (const nome of ["Alfa", "Beta", "Gama", "Delta"]) await paciente(nome);
    const respAlfa = await responsavel("Alfa Smoke", ["Alfa"], "Alfa");
    const respBeta = await responsavel("Responsavel Beta", ["Beta"]);
    const respFamilia = await responsavel("Responsavel Familia", ["Gama", "Delta"]);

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
    const alfa = await cobrar("Alfa", [await sessao("Alfa", "2026-10-12", 150.5), await sessao("Alfa", "2026-10-05", 100)], respAlfa, "2026-10");
    await cobrar("Beta", [await sessao("Beta", "2026-11-03", 60)], respBeta, "2026-11");
    await cobrar("Beta", [await sessao("Beta", "2026-10-06", 80)], respBeta, "2026-10");
    await cobrar("Gama", [await sessao("Gama", "2026-10-07", 90), await sessao("Delta", "2026-10-08", 110)], respFamilia, "2026-10");
    const cancelada = await cobrar("Alfa", [await sessao("Alfa", "2026-10-19", 700)], respAlfa, "2026-10");
    falha(await usuario.rpc("cancelar_cobranca", { p_cobranca: cancelada }));
    const recebida = await cobrar("Alfa", [await sessao("Alfa", "2026-10-26", 900)], respAlfa, "2026-10");
    const conta = falha(await admin.from("ContaFinanceira").insert({ owner: userId, nome: "Conta Smoke" }).select("id").single()).id;
    falha(await usuario.rpc("receber_cobranca", { p_cobranca: recebida, p_data: "2026-10-27", p_conta: conta, p_forma: "Pix" }));

    const errosJs = [];
    const contexto = await browser.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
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
    const itens = page.locator("[data-item-relatorio]");
    const principal = page.locator("main");
    const total = async () => normal(await page.locator("[data-total-relatorio]").innerText());
    const titulos = async () => (await itens.locator("[data-titulo-item]").allInnerTexts()).map((t) => t.trim());

    const textoAlfa = [
      "Olá! Tudo bem?",
      "",
      "Seguem os atendimentos para pagamento:",
      "",
      "• 05/10/2026 - R$ 100,00",
      "• 12/10/2026 - R$ 150,50",
      "",
      "*Total: R$ 250,50*",
      "",
      "Chave PIX:",
      "pix-ficticio@example.invalid",
      "",
      "Qualquer dúvida, estou à disposição.",
    ].join("\n");

    await cenario("entrada pela lista", async () => {
      await abrir("/cobrancas?mes=2026-10&situacao=recebida");
      await page.getByRole("link", { name: "Relatório em aberto" }).click();
      await page.waitForURL((u) => u.pathname === "/cobrancas/relatorio", { timeout: 30000 });
      const url = new URL(page.url());
      ok("o botão da lista leva o mês filtrado", url.searchParams.get("mes") === "2026-10", url.search);
    });

    await cenario("todas em aberto", async () => {
      await abrir("/cobrancas/relatorio");
      ok("total geral só das em aberto", (await total()).includes("VALOR TOTAL (4 cobranças): R$ 590,50"), await total());
      const nomes = await titulos();
      ok("em ordem de nome e de data",
        nomes.join(" | ") === "Alfa Smoke | Beta Smoke | Beta Smoke | Gama Smoke e Delta Smoke", nomes.join(" | "));
      const linhas = (await page.locator("[data-resumo-relatorio] li").allInnerTexts()).map((t) =>
        normal(t).split(/\s+/).join(" ").trim(),
      );
      ok("o resumo tem uma linha por cobrança, com nome e valor",
        linhas.join(" | ") === "1. Alfa Smoke R$ 250,50 | 2. Beta Smoke R$ 80,00 | 3. Beta Smoke R$ 60,00 | 4. Gama Smoke e Delta Smoke R$ 200,00",
        linhas.join(" | "));
      const [resumo, mensagens] = await Promise.all([page.locator("[data-resumo-relatorio]").boundingBox(), itens.nth(0).boundingBox()]);
      ok("o resumo vem antes das mensagens", resumo && mensagens && resumo.y + resumo.height <= mensagens.y);

      const primeiro = normal(await itens.nth(0).locator("[data-mensagem]").innerText());
      ok("a mensagem é a mesma da cobrança, com a chave PIX", primeiro === textoAlfa, JSON.stringify(primeiro));
      await abrir(`/cobrancas/${alfa}`);
      const naTela = normal(await page.getByLabel("Mensagem para o paciente").inputValue());
      ok("confere com o texto da tela da cobrança", naTela === primeiro, JSON.stringify(naTela));
      await abrir("/cobrancas/relatorio");
      ok("mostra quem paga quando é outra pessoa",
        (await itens.nth(1).innerText()).includes("Quem paga: Responsavel Beta") && !(await itens.nth(0).innerText()).includes("Quem paga"));
    });

    await cenario("filtro de mês", async () => {
      await abrir("/cobrancas/relatorio?mes=2026-10");
      ok("só o mês pedido", (await itens.count()) === 3 && (await total()).includes("R$ 530,50"), await total());
      ok("o mês aparece por extenso", (await principal.innerText()).includes("Outubro/2026"));
    });

    await cenario("filtro de paciente", async () => {
      await abrir(`/cobrancas/relatorio?paciente=${pac.Delta}`);
      ok("traz a cobrança conjunta em que o paciente entra",
        (await itens.count()) === 1 && (await total()).includes("R$ 200,00"), await total());
    });

    await cenario("TXT", async () => {
      await abrir("/cobrancas/relatorio?mes=2026-10");
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Baixar TXT" }).click(),
      ]);
      ok("nome do arquivo com o mês", download.suggestedFilename() === "cobrancas-em-aberto-2026-10.txt", download.suggestedFilename());
      const bruto = readFileSync(await download.path(), "utf8");
      ok("abre certo no Bloco de Notas (acentos e quebras de linha)",
        bruto.charCodeAt(0) === 0xfeff && bruto.includes("\r\n") && !/[^\r]\n/.test(bruto));
      const texto = normal(bruto);
      ok("tem as três mensagens e o total",
        texto.includes(textoAlfa) && texto.split("Olá! Tudo bem?").length === 4 &&
        texto.includes("VALOR TOTAL (3 cobranças): R$ 530,50") && !texto.includes("900,00") && !texto.includes("700,00"));
      ok("o TXT começa com o resumo",
        texto.includes("RESUMO\n1) Alfa Smoke - R$ 250,50\n2) Beta Smoke - R$ 80,00\n3) Gama Smoke e Delta Smoke - R$ 200,00\n"));
    });

    // O layout de todas as telas mudou por causa da impressão: na tela, nada muda.
    await cenario("menu na tela", async () => {
      await abrir("/cobrancas");
      const menu = await page.locator("aside").last().boundingBox();
      const conteudo = await principal.boundingBox();
      ok("no computador o menu continua ao lado do conteúdo",
        menu && menu.x === 0 && menu.height >= 900 && conteudo.x >= menu.width, JSON.stringify({ menu, conteudo }));
      mkdirSync(".smoke", { recursive: true });
      await page.screenshot({ path: ".smoke/relatorio-lista.png" });
      await page.setViewportSize({ width: 390, height: 800 });
      await abrir("/cobrancas");
      await page.locator("header button, button[aria-label*='menu' i]").first().click();
      ok("no celular o menu ainda abre", await page.getByRole("link", { name: "Agenda" }).first().isVisible());
      await abrir("/cobrancas");
      await page.screenshot({ path: ".smoke/relatorio-lista-celular.png" });
      await page.setViewportSize({ width: 1366, height: 900 });
    });

    await cenario("impressão / PDF", async () => {
      await abrir("/cobrancas/relatorio");
      await page.setViewportSize({ width: 794, height: 1123 }); // folha A4
      mkdirSync(".smoke", { recursive: true });
      await page.screenshot({ path: ".smoke/relatorio-tela.png", fullPage: true });
      await page.emulateMedia({ media: "print" });
      const visiveis = await page.evaluate(() =>
        [...document.querySelectorAll("a, button, nav, aside, header")]
          .filter((el) => el.offsetParent !== null || el.getClientRects().length > 0)
          .filter((el) => !el.closest("[data-item-relatorio]"))
          .map((el) => `${el.tagName}:${(el.textContent ?? "").trim().slice(0, 30)}`),
      );
      ok("no papel não saem menu nem botões", visiveis.length === 0, visiveis.join(" | "));
      ok("no papel saem o total e as mensagens", (await page.locator("[data-total-relatorio]").isVisible()) && (await itens.count()) === 4);
      await page.pdf({ path: ".smoke/relatorio.pdf", format: "A4", margin: { top: "12mm", bottom: "12mm", left: "12mm", right: "12mm" } });
      await page.emulateMedia({ media: "screen" });
      await page.setViewportSize({ width: 1366, height: 900 });
    });

    await cenario("nada a cobrar", async () => {
      await abrir("/cobrancas/relatorio?mes=2025-01");
      ok("avisa que não há cobrança em aberto",
        (await itens.count()) === 0 && (await principal.innerText()).includes("Nenhuma cobrança em aberto"));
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
