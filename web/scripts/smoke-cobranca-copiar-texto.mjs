// Smoke test da mensagem de cobrança para copiar e colar no WhatsApp, na tela
// /cobrancas/{id}. Usuário e dados descartáveis, criados e apagados aqui.
// Rodar com o preview standalone no ar, de dentro de web/:
//   BASE=http://localhost:3100 node --env-file=.env.local scripts/smoke-cobranca-copiar-texto.mjs
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";

const BASE = process.env.BASE ?? "http://localhost:3100";
const semSessao = { auth: { persistSession: false } };
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, semSessao);
const suf = String(Date.now()).slice(-7);
const email = `smoke-copiar-${suf}@example.invalid`;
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
    for (const nome of ["Alfa", "Beta", "Gama", "Delta"]) await paciente(nome);
    const respAlfa = await responsavel("Alfa Smoke", ["Alfa"], "Alfa");
    const respBeta = await responsavel("Responsavel Beta", ["Beta"]);
    const respFamilia = await responsavel("Responsavel Familia", ["Gama", "Delta"]);

    // As cobranças são criadas pela mesma função do banco que a tela usa.
    const usuario = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, semSessao);
    falha(await usuario.auth.signInWithPassword({ email, password: senha }));
    const cobrar = async (quem, sessoes, resp) =>
      Number(
        falha(
          await usuario.rpc("criar_cobranca", {
            p_paciente: pac[quem], p_sessoes: sessoes, p_tipo_documento: "recibo",
            p_periodo: "2026-10-01", p_responsavel: resp, p_emissao_por: null,
          }),
        ),
      );
    const alfa = await cobrar("Alfa", [await sessao("Alfa", "2026-10-12", 150.5), await sessao("Alfa", "2026-10-05", 100)], respAlfa);
    const beta = await cobrar("Beta", [await sessao("Beta", "2026-10-06", 80)], respBeta);
    const familia = await cobrar("Gama", [await sessao("Gama", "2026-10-07", 90), await sessao("Delta", "2026-10-08", 110)], respFamilia);
    const cancelada = await cobrar("Alfa", [await sessao("Alfa", "2026-10-19", 100)], respAlfa);
    falha(await usuario.rpc("cancelar_cobranca", { p_cobranca: cancelada }));

    const errosJs = [];
    const contexto = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await contexto.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
    const page = await contexto.newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => errosJs.push(e.message));
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="email"]', email);
    await page.fill('input[name="senha"]', senha);
    await Promise.all([page.waitForURL((x) => !x.pathname.startsWith("/login"), { timeout: 20000 }), page.click('button[type="submit"]')]);

    const quadro = page.locator("[data-texto-cobranca]");
    const campo = quadro.getByLabel("Mensagem para o paciente");
    const botao = quadro.getByRole("button", { name: "Copiar texto" });
    const abrir = async (id) => {
      await page.goto(`${BASE}/cobrancas/${id}`, { timeout: 60000 });
      await page.waitForLoadState("networkidle");
    };
    const areaDeTransferencia = async () => (await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r", "");

    const esperado = [
      "Olá! Tudo bem?",
      "",
      "Seguem os atendimentos para pagamento:",
      "",
      "• 05/10/2026 - R$ 100,00",
      "• 12/10/2026 - R$ 150,50",
      "",
      "*Total: R$ 250,50*",
      "",
      "Qualquer dúvida, estou à disposição.",
    ].join("\n");

    await cenario("copiar", async () => {
      await abrir(alfa);
      await botao.click();
      await quadro.getByText("Copiado!").waitFor();
      const copiado = await areaDeTransferencia();
      ok("copia datas em ordem, valor de cada um e total", copiado === esperado, JSON.stringify(copiado));
    });

    await cenario("texto ajustado", async () => {
      await campo.fill(`${esperado}\nChave PIX: pix-ficticio@example.invalid`);
      await botao.click();
      await quadro.getByText("Copiado!").waitFor();
      ok("copia o que foi ajustado", (await areaDeTransferencia()).endsWith("Chave PIX: pix-ficticio@example.invalid"));
    });

    const salvarPix = async (chave) => {
      await page.goto(`${BASE}/configuracoes/conta`, { timeout: 60000 });
      await page.waitForLoadState("networkidle");
      await page.getByLabel("Chave PIX").fill(chave);
      await page.getByRole("button", { name: "Salvar" }).click();
      await page.getByText("Dados salvos.").waitFor({ timeout: 30000 });
    };
    const convite = quadro.getByRole("link", { name: "Cadastre sua chave PIX" });

    await cenario("sem chave PIX cadastrada", async () => {
      await abrir(alfa);
      ok("convida a cadastrar a chave", (await convite.count()) === 1 && (await convite.getAttribute("href")) === "/configuracoes/conta");
    });

    await cenario("com chave PIX cadastrada", async () => {
      await salvarPix("  pix-ficticio@example.invalid  ");
      const { chave_pix } = falha(await admin.from("Usuarios").select("chave_pix").eq("id_user", userId).single());
      ok("salva a chave em Meus Dados", chave_pix === "pix-ficticio@example.invalid", String(chave_pix));
      await abrir(alfa);
      await botao.click();
      await quadro.getByText("Copiado!").waitFor();
      const copiado = await areaDeTransferencia();
      ok("a chave entra sozinha na mensagem copiada",
        copiado === esperado.replace("*Total: R$ 250,50*\n", "*Total: R$ 250,50*\n\nChave PIX:\npix-ficticio@example.invalid\n"),
        JSON.stringify(copiado));
      ok("não convida mais a cadastrar", (await convite.count()) === 0);
    });

    await cenario("chave apagada", async () => {
      await salvarPix("");
      await abrir(alfa);
      ok("a mensagem volta a sair sem a chave", (await campo.inputValue()) === esperado);
    });

    await cenario("outra pessoa paga", async () => {
      await abrir(beta);
      const texto = await campo.inputValue();
      ok("diz de quem são os atendimentos", texto.includes("Seguem os atendimentos de Beta Smoke para pagamento:"), JSON.stringify(texto));
    });

    await cenario("conjunta", async () => {
      await abrir(familia);
      const texto = await campo.inputValue();
      ok("nomeia o paciente em cada linha",
        texto.includes("• 07/10/2026 - Gama Smoke - R$ 90,00") && texto.includes("• 08/10/2026 - Delta Smoke - R$ 110,00"),
        JSON.stringify(texto));
      ok("total da conjunta", texto.includes("*Total: R$ 200,00*"));
    });

    await cenario("cancelada", async () => {
      await abrir(cancelada);
      ok("cobrança cancelada não oferece o texto", (await quadro.count()) === 0);
    });

    await cenario("navegador sem permissão de copiar", async () => {
      await abrir(alfa);
      await page.evaluate(() => {
        navigator.clipboard.writeText = () => Promise.reject(new Error("negado"));
      });
      await botao.click();
      await quadro.getByText("Não foi possível copiar").waitFor();
      const selecionado = await campo.evaluate((el) => el.selectionStart === 0 && el.selectionEnd === el.value.length);
      ok("avisa e deixa o texto selecionado", selecionado);
    });

    await cenario("a largura muda com a tela aberta", async () => {
      await page.setViewportSize({ width: 1366, height: 900 });
      await abrir(familia);
      await page.setViewportSize({ width: 375, height: 800 });
      await page.waitForTimeout(300);
      ok("o campo se ajusta quando a tela estreita", await campo.evaluate((el) => el.scrollHeight <= el.clientHeight + 1));
    });

    await cenario("no celular", async () => {
      await page.setViewportSize({ width: 375, height: 800 });
      await abrir(familia);
      const sobra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      ok("sem rolagem lateral", sobra <= 0, String(sobra));
      ok("o campo mostra a mensagem inteira sem rolar", await campo.evaluate((el) => el.scrollHeight <= el.clientHeight + 1));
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
