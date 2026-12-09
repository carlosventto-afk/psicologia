// Smoke test do envio da cobrança por e-mail (tela da cobrança e envio em lote) e do
// link do WhatsApp. Usuário e dados descartáveis, criados e apagados aqui.
//
// Sobe o próprio preview na porta 3102, com o provedor de e-mail trocado por um
// servidor falso local (porta 3199): nenhum e-mail de verdade é enviado. Precisa do
// build feito, com public e .next/static copiados para o standalone. De dentro de web/:
//   node --env-file=.env.local scripts/smoke-cobranca-envio.mjs
import http from "node:http";
import { spawn } from "node:child_process";
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";

const PORTA = 3102;
const PORTA_FALSA = 3199;
const BASE = `http://localhost:${PORTA}`;
const semSessao = { auth: { persistSession: false } };
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, semSessao);
const suf = String(Date.now()).slice(-7);
const email = `smoke-envio-${suf}@example.invalid`;
const senha = `Smoke-${suf}-Xy!`;
const emailConsultorio = `consultorio-${suf}@example.invalid`;
const FALHA = "falha@example.invalid";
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
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
async function esperarAte(cond, ms = 15000) {
  const limite = Date.now() + ms;
  while (Date.now() < limite) {
    if (await cond()) return true;
    await esperar(150);
  }
  return false;
}

// Provedor de e-mail falso: guarda cada pedido; FALHA devolve 500; latenciaMs atrasa a resposta.
const recebidos = [];
let latenciaMs = 0;
const paraQuem = (destino) => recebidos.filter((r) => (r.to ?? []).includes(destino));
function subirProvedorFalso() {
  const servidor = http.createServer((req, res) => {
    let corpo = "";
    req.on("data", (pedaco) => (corpo += pedaco));
    req.on("end", async () => {
      let json = {};
      try {
        json = JSON.parse(corpo);
      } catch {
        // corpo inválido: guardado vazio
      }
      recebidos.push({ auth: req.headers.authorization, ...json });
      if (latenciaMs) await esperar(latenciaMs);
      const falhar = (json.to ?? []).includes(FALHA);
      res.writeHead(falhar ? 500 : 200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(falhar ? { message: "falha do provedor falso" } : { id: `falso-${recebidos.length}` }));
    });
  });
  return new Promise((resolve, reject) => {
    servidor.once("error", reject);
    servidor.listen(PORTA_FALSA, "127.0.0.1", () => resolve(servidor));
  });
}

async function subirPreview() {
  // Outro servidor na porta responderia no lugar deste, sem o provedor falso.
  const ocupada = await fetch(`${BASE}/login`).then(() => true, () => false);
  if (ocupada) throw new Error(`A porta ${PORTA} já está em uso.`);
  const servidor = spawn(process.execPath, [".next/standalone/server.js"], {
    env: {
      ...process.env,
      PORT: String(PORTA),
      HOSTNAME: "localhost",
      SUPABASE_SERVICE_ROLE_KEY: "invalida",
      RESEND_API_KEY: "chave-falsa",
      RESEND_API_URL: `http://127.0.0.1:${PORTA_FALSA}/emails`,
    },
    stdio: "ignore",
  });
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${BASE}/login`)).ok) return servidor;
    } catch {
      // ainda subindo
    }
    await esperar(500);
  }
  servidor.kill();
  throw new Error("O preview não respondeu.");
}

let userId = null;
let consultorio = null;
const pac = {};
const resp = {};
const cob = {};

async function paciente(nome, extra = {}) {
  pac[nome] = falha(
    await admin.from("Paciente").insert({ owner: userId, nome: `${nome} Smoke`, documento: "recibo", ...extra }).select("id").single(),
  ).id;
  falha(await admin.from("PacienteResponsavelFinanceiro").delete().eq("paciente", pac[nome]));
}
async function responsavel(nome, pacientes, campos = {}) {
  const id = falha(
    await admin.from("ResponsavelFinanceiro").insert({ owner: userId, nome, paciente_vinculado: null, ...campos }).select("id").single(),
  ).id;
  resp[nome] = id;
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
        await admin.from("CobrancaEnvio").delete().in("cobranca", ids);
        await admin.from("CobrancaSessao").delete().in("cobranca", ids);
        await admin.from("Cobranca").delete().in("id", ids);
      }
      for (const tabela of [
        "RecebimentoSessao", "Recebimento", "LancamentoFinanceiro", "ContaFinanceira",
        "Sessao", "PacienteResponsavelFinanceiro", "ResponsavelFinanceiro", "Paciente", "Consultorio",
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
  let servidor = null;
  let provedor = null;
  let browser = null;
  try {
    provedor = await subirProvedorFalso();
    servidor = await subirPreview();
    browser = await chromium.launch();
    userId = falha(await admin.auth.admin.createUser({ email, password: senha, email_confirm: true })).user.id;
    falha(
      await admin.from("Usuarios").insert({
        id_user: userId, nome: "Smoke Profissional", email, contato: 11999990009,
        role: "psicologo", aprovado: true, plano: "gestao", crp_conferido: false,
        chave_pix: "pix-ficticio@example.invalid",
      }),
    );
    consultorio = falha(
      await admin.from("Consultorio").insert({ owner: userId, nome: "Sala Smoke", email_atendimento: emailConsultorio }).select("id").single(),
    ).id;

    // Alfa: responsável com e-mail e telefone, paciente num consultório com e-mail de atendimento.
    await paciente("Alfa", { consultorio });
    await responsavel("Responsavel Alfa", ["Alfa"], { email: "alfa-resp@example.invalid", telefone: "(11) 99999-0001" });
    // Beta: o próprio paciente paga, só ele tem e-mail e telefone; sem consultório.
    await paciente("Beta", { email: "beta-pac@example.invalid", telefone: "11999990002" });
    await responsavel("Beta Smoke", ["Beta"], { paciente_vinculado: pac.Beta });
    // Gama: outra pessoa paga e não tem e-mail; o paciente tem, mas não pode receber.
    await paciente("Gama", { email: "gama-pac@example.invalid" });
    await responsavel("Responsavel Gama", ["Gama"]);
    // Delta: o provedor falso devolve 500.
    await paciente("Delta");
    await responsavel("Responsavel Delta", ["Delta"], { email: FALHA });
    for (const nome of ["Eps", "Zeta"]) {
      await paciente(nome);
      await responsavel(`Responsavel ${nome}`, [nome], { email: `${nome.toLowerCase()}-resp@example.invalid` });
    }

    // As cobranças são criadas pela mesma função do banco que a tela usa.
    const usuario = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, semSessao);
    falha(await usuario.auth.signInWithPassword({ email, password: senha }));
    const cobrar = async (quem, responsavelId, data, valor) =>
      Number(
        falha(
          await usuario.rpc("criar_cobranca", {
            p_paciente: pac[quem], p_sessoes: [await sessao(quem, data, valor)], p_tipo_documento: "recibo",
            p_periodo: `${data.slice(0, 7)}-01`, p_responsavel: responsavelId, p_emissao_por: null,
          }),
        ),
      );
    cob.Alfa = await cobrar("Alfa", resp["Responsavel Alfa"], "2026-10-12", 150.5);
    cob.Beta = await cobrar("Beta", resp["Beta Smoke"], "2026-10-13", 80);
    cob.Gama = await cobrar("Gama", resp["Responsavel Gama"], "2026-10-14", 90);
    cob.Delta = await cobrar("Delta", resp["Responsavel Delta"], "2026-10-15", 110);
    cob.Eps = await cobrar("Eps", resp["Responsavel Eps"], "2026-10-16", 120);
    cob.Zeta = await cobrar("Zeta", resp["Responsavel Zeta"], "2026-10-17", 130);

    const errosJs = [];
    const contexto = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page = await contexto.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", (e) => errosJs.push(e.message));
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="email"]', email);
    await page.fill('input[name="senha"]', senha);
    await Promise.all([page.waitForURL((x) => !x.pathname.startsWith("/login"), { timeout: 20000 }), page.click('button[type="submit"]')]);

    const abrir = async (caminho) => {
      await page.goto(`${BASE}${caminho}`, { timeout: 60000 });
      await page.waitForLoadState("networkidle");
    };
    const envios = async (cobrancaId) =>
      falha(await admin.from("CobrancaEnvio").select("situacao, destinatario, owner, erro").eq("cobranca", cobrancaId));
    const quadro = page.locator("[data-texto-cobranca]");
    const caixa = quadro.getByLabel("Mensagem para o paciente");
    const botaoEnviar = (nome = "Enviar por e-mail") => quadro.getByRole("button", { name: nome });
    const hrefZap = () => quadro.locator("[data-whatsapp]").getAttribute("href");

    await cenario("envio pela tela da cobrança", async () => {
      await abrir(`/cobrancas/${cob.Alfa}`);
      ok("mostra para quem vai", (await quadro.locator("[data-destinatario]").innerText()) === "alfa-resp@example.invalid");
      await caixa.fill(`${await caixa.inputValue()}\n\nLinha ajustada no teste.`);
      await botaoEnviar().click();
      await quadro.getByText("Enviado para alfa-resp@example.invalid.").waitFor();
      const pedidos = paraQuem("alfa-resp@example.invalid");
      ok("um único pedido ao provedor", pedidos.length === 1, String(pedidos.length));
      const p = pedidos[0] ?? {};
      ok("remetente com o nome do profissional", p.from === '"Smoke Profissional via PsiAgente" <no-reply@psiagente.com.br>', p.from);
      ok("a resposta vai para o e-mail do consultório", p.reply_to === emailConsultorio, p.reply_to);
      ok("assunto neutro", p.subject === "Pagamento em aberto - Smoke Profissional", p.subject);
      ok("o corpo é o texto ajustado, em HTML e em texto",
        normal(p.text ?? "").includes("Linha ajustada no teste.") && normal(p.text ?? "").includes("Total: R$ 150,50") &&
        (p.html ?? "").includes("<strong>Total: R$ 150,50</strong>") && (p.html ?? "").includes("Linha ajustada no teste."));
      ok("a chave do provedor vai no cabeçalho", p.auth === "Bearer chave-falsa");
      const linhas = await envios(cob.Alfa);
      ok("o envio fica registrado",
        linhas.length === 1 && linhas[0].situacao === "enviado" && linhas[0].destinatario === "alfa-resp@example.invalid" && linhas[0].owner === userId);
      await abrir(`/cobrancas/${cob.Alfa}`);
      ok("o histórico aparece na tela",
        (await page.locator("[data-historico-envios]").innerText()).includes("alfa-resp@example.invalid") &&
        (await page.locator("[data-historico-envios]").innerText()).includes("Enviado"));
      ok("o botão passa a Enviar de novo", await botaoEnviar("Enviar de novo").isVisible());
    });

    await cenario("clique duplo", async () => {
      await botaoEnviar("Enviar de novo").click();
      await quadro.getByText("Esta cobrança acabou de ser enviada").waitFor();
      ok("o segundo envio é recusado sem novo pedido ao provedor", paraQuem("alfa-resp@example.invalid").length === 1);
      ok("e sem novo registro", (await envios(cob.Alfa)).length === 1);
    });

    await cenario("WhatsApp", async () => {
      const texto = await caixa.inputValue();
      ok("o link leva o telefone com 55 e o texto atual", (await hrefZap()) === `https://wa.me/5511999990001?text=${encodeURIComponent(texto)}`);
      await caixa.fill(`${texto} extra`);
      ok("o link acompanha o que está na caixa", (await hrefZap()) === `https://wa.me/5511999990001?text=${encodeURIComponent(`${texto} extra`)}`);
      const alvo = quadro.locator("[data-whatsapp]");
      ok("abre em outra aba, sem passar a página de origem",
        (await alvo.getAttribute("target")) === "_blank" && ((await alvo.getAttribute("rel")) ?? "").includes("noopener"));
    });

    await cenario("o próprio paciente paga", async () => {
      await abrir(`/cobrancas/${cob.Beta}`);
      ok("usa o e-mail do paciente", (await quadro.locator("[data-destinatario]").innerText()) === "beta-pac@example.invalid");
      await botaoEnviar().click();
      await quadro.getByText("Enviado para beta-pac@example.invalid.").waitFor();
      const p = paraQuem("beta-pac@example.invalid")[0] ?? {};
      ok("sem consultório, a resposta vai para a conta", p.reply_to === email, p.reply_to);
    });

    await cenario("sem e-mail de quem paga", async () => {
      await abrir(`/cobrancas/${cob.Gama}`);
      ok("avisa que falta o e-mail", (await quadro.locator("[data-sem-email]").innerText()).includes("Sem e-mail cadastrado."));
      ok("o botão fica desabilitado", await botaoEnviar().isDisabled());
      ok("leva ao cadastro do responsável",
        ((await quadro.getByRole("link", { name: "Cadastrar e-mail" }).getAttribute("href")) ?? "") === `/responsaveis-financeiros/${resp["Responsavel Gama"]}/editar`);
      ok("o e-mail do paciente nunca recebe", paraQuem("gama-pac@example.invalid").length === 0);
      ok("sem telefone, não há link do WhatsApp", (await quadro.locator("[data-whatsapp]").count()) === 0);
    });

    await cenario("falha do provedor", async () => {
      await abrir(`/cobrancas/${cob.Delta}`);
      await botaoEnviar().click();
      await quadro.getByText("Não foi possível enviar agora. Tente de novo.").waitFor();
      ok("um pedido só, sem repetição", paraQuem(FALHA).length === 1, String(paraQuem(FALHA).length));
      const linhas = await envios(cob.Delta);
      ok("a falha fica registrada com o erro", linhas.length === 1 && linhas[0].situacao === "falhou" && (linhas[0].erro ?? "").includes("500"), JSON.stringify(linhas));
      await abrir(`/cobrancas/${cob.Delta}`);
      ok("o histórico mostra a falha", (await page.locator("[data-historico-envios]").innerText()).includes("Falhou"));
      ok("depois de falhar dá para tentar de novo", await botaoEnviar().isEnabled());
    });

    await cenario("envio em lote", async () => {
      await abrir("/cobrancas/enviar");
      const texto = normal(await page.locator("[data-contagem]").innerText()).split(/\s+/).join(" ");
      ok("conta com e-mail, sem e-mail e já enviadas", texto.includes("5 cobranças com e-mail · 1 sem e-mail · 2 já enviadas"), texto);
      const marcadas = page.locator('[data-linha-envio] input[type="checkbox"]:checked');
      ok("marcadas só as com e-mail que ainda não foram enviadas", (await marcadas.count()) === 3);
      ok("quem está sem e-mail não pode ser marcado",
        await page.locator("[data-linha-envio]", { hasText: "Gama Smoke" }).locator('input[type="checkbox"]').isDisabled());
      ok("as já enviadas mostram quando", (await page.locator("[data-linha-envio]", { hasText: "Alfa Smoke" }).innerText()).includes("Enviado em"));
      ok("cada linha tem a mensagem e o link do WhatsApp",
        (await page.locator("[data-linha-envio]", { hasText: "Alfa Smoke" }).locator("[data-whatsapp]").count()) === 1 &&
        (await page.locator("[data-linha-envio]", { hasText: "Alfa Smoke" }).locator("details").count()) === 1);

      await page.getByRole("button", { name: "Enviar 3 e-mails" }).click();
      ok("pede confirmação", (await page.locator("[data-confirmacao]").innerText()).includes("Enviar 3 e-mails agora?"));
      await page.getByRole("button", { name: "Cancelar" }).click();
      ok("cancelar volta sem enviar", (await page.locator("[data-confirmacao]").count()) === 0 && paraQuem("eps-resp@example.invalid").length === 0);

      await page.getByRole("button", { name: "Enviar 3 e-mails" }).click();
      await page.getByRole("button", { name: "Confirmar envio" }).click();
      await page.locator("[data-resumo-envio]").waitFor({ timeout: 30000 });
      const resumo = normal(await page.locator("[data-resumo-envio]").innerText());
      ok("o resumo diz quantos foram e quantos falharam", resumo.includes("2 e-mails enviados, 1 falhou."), resumo);
      ok("e qual falhou, com o motivo", resumo.includes("Delta Smoke: Não foi possível enviar agora. Tente de novo."), resumo);
      ok("cada pagador recebeu um e-mail", paraQuem("eps-resp@example.invalid").length === 1 && paraQuem("zeta-resp@example.invalid").length === 1);
      ok("as enviadas ficam registradas",
        (await envios(cob.Eps)).some((e) => e.situacao === "enviado") && (await envios(cob.Zeta)).some((e) => e.situacao === "enviado"));
      ok("depois do envio só a que falhou continua marcada", (await marcadas.count()) === 1);

      await page.getByRole("button", { name: "Tentar de novo as que falharam" }).click();
      ok("tentar de novo pede só a que falhou", await esperarAte(() => paraQuem(FALHA).length === 3), String(paraQuem(FALHA).length));
      ok("sem novo e-mail para quem já recebeu", paraQuem("eps-resp@example.invalid").length === 1);
    });

    await cenario("parar o envio em lote", async () => {
      for (const nome of ["Teta", "Iota", "Kappa"]) {
        await paciente(nome);
        await responsavel(`Responsavel ${nome}`, [nome], { email: `${nome.toLowerCase()}-resp@example.invalid` });
        cob[nome] = await cobrar(nome, resp[`Responsavel ${nome}`], "2026-10-20", 100);
      }
      latenciaMs = 900;
      await abrir("/cobrancas/enviar");
      await page.locator("[data-linha-envio]", { hasText: "Delta Smoke" }).locator('input[type="checkbox"]').uncheck();
      await page.getByRole("button", { name: "Enviar 3 e-mails" }).click();
      await page.getByRole("button", { name: "Confirmar envio" }).click();
      await page.locator("[data-andamento]", { hasText: "Enviando 1 de 3" }).waitFor({ timeout: 20000 });
      await page.getByRole("button", { name: "Parar" }).click();
      await page.locator("[data-resumo-envio]").waitFor({ timeout: 30000 });
      latenciaMs = 0;
      const resumo = normal(await page.locator("[data-resumo-envio]").innerText());
      const novos = ["teta", "iota", "kappa"].reduce((n, nome) => n + paraQuem(`${nome}-resp@example.invalid`).length, 0);
      ok("o resumo diz onde parou", resumo.includes("Parou em"), resumo);
      ok("parou antes de enviar todos", novos >= 1 && novos < 3, String(novos));
    });

    ok("nenhum erro de JavaScript na página", errosJs.length === 0, errosJs.join(" | "));
  } finally {
    if (browser) await browser.close();
    if (servidor) servidor.kill();
    if (provedor) provedor.close();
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
