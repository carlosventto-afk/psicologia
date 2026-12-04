// Smoke test do botão que gera de uma vez as cobranças de uma competência, em
// /cobrancas/nova. Usuário e dados descartáveis, criados e apagados aqui.
// Rodar com o preview standalone no ar, de dentro de web/:
//   BASE=http://localhost:3100 node --env-file=.env.local scripts/smoke-cobranca-gerar-todas.mjs
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";

const BASE = process.env.BASE ?? "http://localhost:3100";
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const suf = String(Date.now()).slice(-7);
const email = `smoke-gerar-${suf}@example.invalid`;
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
let anterior = null; // cobrança que já existia: não pode entrar no lote
let usuario = null; // cliente autenticado como o profissional de teste

async function paciente(chave, extra = {}) {
  pac[chave] = falha(
    await admin.from("Paciente").insert({ owner: userId, nome: `${chave} Smoke`, documento: "recibo", ...extra }).select("id").single(),
  ).id;
  falha(await admin.from("PacienteResponsavelFinanceiro").delete().eq("paciente", pac[chave]));
}
async function responsaveis(chave, quantos) {
  for (let i = 0; i < quantos; i++) {
    const r = falha(
      await admin.from("ResponsavelFinanceiro").insert({ owner: userId, nome: `Resp ${chave} ${i}` }).select("id").single(),
    ).id;
    falha(await admin.from("PacienteResponsavelFinanceiro").insert({ paciente: pac[chave], responsavel: r, owner: userId }));
  }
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
      .select("id, situacao, paciente, valor_total, tipo_documento, emissao_por, periodo_referencia, CobrancaSessao(sessao, ativa)")
      .eq("owner", userId)
      .neq("id", anterior ?? 0)
      .order("id"),
  );
const abertas = async () => (await cobrancas()).filter((c) => c.situacao === "aberta");
const situacaoDe = async (id) => falha(await admin.from("Cobranca").select("situacao").eq("id", id).single()).situacao;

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
    await paciente("Ana");
    await paciente("Bia", { documento: "nota_fiscal", nota_por_sessao: true });
    await paciente("Caio");
    await paciente("Davi");
    await paciente("Eva");
    await responsaveis("Ana", 1);
    await responsaveis("Bia", 1);
    await responsaveis("Caio", 2);
    await responsaveis("Eva", 1);
    // Nenhuma marcada como realizada: é assim que a agenda é usada.
    await criarSessao("ana1", "Ana", "2026-10-05", 100);
    await criarSessao("ana2", "Ana", "2026-10-12", 100);
    await criarSessao("bia1", "Bia", "2026-10-06", 80);
    await criarSessao("caio1", "Caio", "2026-10-07", 50);
    await criarSessao("davi1", "Davi", "2026-10-08", 60);
    await criarSessao("eva1", "Eva", "2026-10-09", 70, "Cancelada");
    await criarSessao("anaFutura", "Ana", "2027-03-08", 100);
    await paciente("Fabi");
    await responsaveis("Fabi", 1);
    await criarSessao("fabi1", "Fabi", "2026-10-10", 90);

    usuario = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
      auth: { persistSession: false },
    });
    falha(await usuario.auth.signInWithPassword({ email, password: senha }));
    const { responsavel } = falha(
      await admin.from("PacienteResponsavelFinanceiro").select("responsavel").eq("paciente", pac.Fabi).single(),
    );
    anterior = Number(
      falha(
        await usuario.rpc("criar_cobranca", {
          p_paciente: pac.Fabi, p_sessoes: [sessao.fabi1], p_tipo_documento: "recibo",
          p_periodo: "2026-10-01", p_responsavel: responsavel, p_emissao_por: null,
        }),
      ),
    );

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

    await cenario("o que o botão anuncia", async () => {
      await abrir("2026-10");
      const rotulo = (await botao.innerText()).replace(/\s+/g, " ");
      ok("o botão diz quantas e o total", rotulo === "Gerar 2 cobranças · R$ 280,00", rotulo);
      const texto = await quadro.innerText();
      ok("avisa quem fica de fora e por quê",
        texto.includes("Caio Smoke: mais de um responsável financeiro") && texto.includes("Davi Smoke: sem responsável financeiro"));
      ok("mês encerrado não fala em sessão futura", !texto.includes("ainda não aconteceram"));
    });

    await cenario("um clique", async () => {
      await botao.click();
      await quadro.getByText("2 cobranças criadas").waitFor({ timeout: 60000 });
      const criadas = await cobrancas();
      ok("criou exatamente duas", criadas.length === 2, `criadas: ${criadas.length}`);
      const de = (chave) => criadas.find((c) => String(c.paciente) === String(pac[chave]));
      const ana = de("Ana");
      const bia = de("Bia");
      ok("as duas sessões da Ana numa cobrança, com recibo",
        ana && Number(ana.valor_total) === 200 && ana.CobrancaSessao.length === 2 && ana.tipo_documento === "recibo");
      ok("a da Bia segue o cadastro: nota fiscal por sessão",
        bia && Number(bia.valor_total) === 80 && bia.tipo_documento === "nota_fiscal" && bia.emissao_por === "sessao");
      ok("a competência fica registrada", criadas.every((c) => c.periodo_referencia === "2026-10-01"));
      const vinculadas = new Set(criadas.flatMap((c) => c.CobrancaSessao.map((v) => String(v.sessao))));
      ok("quem ficou de fora e a cancelada não foram cobrados",
        ["caio1", "davi1", "eva1", "anaFutura"].every((s) => !vinculadas.has(String(sessao[s]))));
    });

    const desfazer = quadro.getByRole("button", { name: "Desfazer" });
    const rotuloDoBotao = async () => (await botao.innerText()).replace(/\s+/g, " ");

    await cenario("desfazer o lote", async () => {
      await desfazer.click();
      await quadro.getByText("2 cobranças desfeitas").waitFor({ timeout: 60000 });
      const lista = await cobrancas();
      ok("as duas ficam canceladas, sem sessão presa",
        lista.length === 2 && lista.every((c) => c.situacao === "cancelada" && c.CobrancaSessao.every((v) => !v.ativa)));
      ok("a cobrança que já existia continua aberta", (await situacaoDe(anterior)) === "aberta");
      ok("o botão de gerar volta com o mesmo total", (await rotuloDoBotao()) === "Gerar 2 cobranças · R$ 280,00");
      ok("não oferece desfazer de novo", (await desfazer.count()) === 0);
      await botao.click();
      await quadro.getByText("2 cobranças criadas").waitFor({ timeout: 60000 });
      ok("dá para gerar de novo e desfazer o novo lote", (await abertas()).length === 2 && (await desfazer.count()) === 1);
    });

    await cenario("sem duplicar", async () => {
      await abrir("2026-10");
      ok("não há mais o que gerar", (await botao.count()) === 0);
      ok("continuam duas abertas", (await abertas()).length === 2);
    });

    await cenario("mês que não terminou", async () => {
      await abrir("2027-03");
      ok("avisa que há sessões que ainda não aconteceram", (await quadro.innerText()).includes("1 sessão que ainda não aconteceu"));
      const rotulo = (await botao.innerText()).replace(/\s+/g, " ");
      ok("singular no botão", rotulo === "Gerar 1 cobrança · R$ 100,00", rotulo);
    });

    await cenario("desfazer o que já não está aberto", async () => {
      await abrir("2027-03");
      await botao.click();
      await quadro.getByText("1 cobrança criada").waitFor({ timeout: 60000 });
      const nova = (await abertas()).find((c) => c.periodo_referencia === "2027-03-01");
      falha(await usuario.rpc("cancelar_cobranca", { p_cobranca: Number(nova.id) }));
      await desfazer.click();
      await quadro.getByText("Não foi possível desfazer").waitFor({ timeout: 60000 });
      const texto = await quadro.innerText();
      ok("diz qual cobrança e por quê", texto.includes(`#${nova.id}`) && texto.includes("Só é possível cancelar cobrança aberta"),
        texto.replace(/\s+/g, " "));
    });

    await cenario("no celular", async () => {
      await page.setViewportSize({ width: 375, height: 800 });
      await abrir("2027-03");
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
