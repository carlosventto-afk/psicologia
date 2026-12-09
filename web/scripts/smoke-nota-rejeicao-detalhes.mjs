// Smoke test dos detalhes da nota rejeitada na tela /notas-fiscais e da rota
// /api/notas-fiscais/xml-enviado. Usuário e notas descartáveis (dados fictícios),
// criados e apagados aqui.
// Rodar com o preview standalone no ar, de dentro de web/:
//   BASE=http://localhost:3100 node --env-file=.env.local scripts/smoke-nota-rejeicao-detalhes.mjs
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";

const BASE = process.env.BASE ?? "http://localhost:3100";
const semSessao = { auth: { persistSession: false } };
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, semSessao);
const suf = String(Date.now()).slice(-7);
const email = `smoke-rejeicao-${suf}@example.invalid`;
const senha = `Smoke-${suf}-Xy!`;
let falhas = 0;
const ok = (nome, cond, detalhe = "") => {
  if (!cond) falhas++;
  console.log(`${cond ? "PASS" : "FAIL"} ${nome}${detalhe ? ` — ${detalhe}` : ""}`);
};
const falha = (r) => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};

const XML = '<?xml version="1.0"?><DPS versao="1.01"><infDPS><finNFSe>0</finNFSe></infDPS></DPS>';
let userId = null;

async function limpar() {
  try {
    if (userId) {
      const { error: e1 } = await admin.from("NotaFiscal").delete().eq("owner", userId);
      if (e1) console.error(`ERRO NA LIMPEZA de NotaFiscal: ${e1.message}`);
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

async function main() {
  const browser = await chromium.launch();
  try {
    userId = falha(await admin.auth.admin.createUser({ email, password: senha, email_confirm: true })).user.id;
    falha(
      await admin.from("Usuarios").insert({
        id_user: userId, nome: "Smoke Profissional", email, contato: 11999990007,
        role: "psicologo", aprovado: true, plano: "gestao", crp_conferido: false,
      }),
    );
    const pacienteId = falha(
      await admin.from("Paciente").insert({ owner: userId, nome: "Alfa Smoke", documento: "nota_fiscal" }).select("id").single(),
    ).id;
    falha(await admin.from("PacienteResponsavelFinanceiro").delete().eq("paciente", pacienteId));
    const responsavelId = falha(
      await admin
        .from("ResponsavelFinanceiro")
        .insert({ owner: userId, nome: "Alfa Smoke", paciente_vinculado: pacienteId })
        .select("id")
        .single(),
    ).id;
    falha(await admin.from("PacienteResponsavelFinanceiro").insert({ paciente: pacienteId, responsavel: responsavelId, owner: userId }));
    const sessaoId = falha(
      await admin
        .from("Sessao")
        .insert({ owner: userId, paciente: pacienteId, data: "2026-10-05", horario: "10:00", duracao_min: 50, valor: 100, status: "Marcada", Realizado: false })
        .select("id")
        .single(),
    ).id;
    const usuario = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, semSessao);
    falha(await usuario.auth.signInWithPassword({ email, password: senha }));
    const cobranca = Number(
      falha(
        await usuario.rpc("criar_cobranca", {
          p_paciente: pacienteId, p_sessoes: [sessaoId], p_tipo_documento: "nota_fiscal",
          p_periodo: "2026-10-01", p_responsavel: responsavelId, p_emissao_por: null,
        }),
      ),
    );
    const base = { owner: userId, ambiente: "homologacao", serie: "1", cobranca };
    // Segunda cobrança: uma pendente não pode dividir a cobrança com a autorizada.
    const sessao2 = falha(
      await admin
        .from("Sessao")
        .insert({ owner: userId, paciente: pacienteId, data: "2026-10-12", horario: "10:00", duracao_min: 50, valor: 100, status: "Marcada", Realizado: false })
        .select("id")
        .single(),
    ).id;
    const cobranca2 = Number(
      falha(
        await usuario.rpc("criar_cobranca", {
          p_paciente: pacienteId, p_sessoes: [sessao2], p_tipo_documento: "nota_fiscal",
          p_periodo: "2026-10-01", p_responsavel: responsavelId, p_emissao_por: null,
        }),
      ),
    );
    // Rejeitada sem XML (falha ao chamar o serviço) e pendente sem XML (resultado incerto).
    falha(
      await admin.from("NotaFiscal").insert({
        ...base, numero: 903, status: "rejeitada", tentativas: 1,
        ultimo_erro: "Falha ao chamar o serviço de emissão: recusado",
        erros: [{ codigo: "?", titulo: "Falha ao chamar o serviço de emissão", explicacao: "recusado" }],
      }),
    );
    falha(
      await admin.from("NotaFiscal").insert({
        ...base, cobranca: cobranca2, numero: 904, status: "pendente", tentativas: 1,
        ultimo_erro: "Aguardando confirmação da prefeitura (tempo esgotado ao falar com a SEFIN)",
      }),
    );
    const rejeitada = falha(
      await admin
        .from("NotaFiscal")
        .insert({
          ...base, numero: 901, status: "rejeitada", tentativas: 2, xml_dps: XML,
          ultimo_erro: "Estrutura do XML inválida: formato errado.",
          erros: [
            {
              codigo: "E1235", titulo: "Estrutura do XML inválida", explicacao: "formato errado.",
              acao_sugerida: "Contate o suporte.", descricao_original: "Falha no esquema XML do DF-e.",
              complemento: "invalid child element 'finNFSe'",
            },
          ],
        })
        .select("id")
        .single(),
    ).id;
    const autorizada = falha(
      await admin
        .from("NotaFiscal")
        .insert({ ...base, numero: 902, status: "autorizada", xml_dps: XML })
        .select("id")
        .single(),
    ).id;

    const errosJs = [];
    const page = await (await browser.newContext({ viewport: { width: 1366, height: 900 } })).newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", (e) => errosJs.push(e.message));
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="email"]', email);
    await page.fill('input[name="senha"]', senha);
    await Promise.all([page.waitForURL((x) => !x.pathname.startsWith("/login"), { timeout: 20000 }), page.click('button[type="submit"]')]);

    await page.goto(`${BASE}/notas-fiscais`, { timeout: 60000 });
    const cartao = page.locator(".card", { hasText: "Nº 901/1" });
    ok("motivo visível", await cartao.getByText("Estrutura do XML inválida: formato errado.").isVisible());
    ok("o que fazer visível", await cartao.getByText("O que fazer: Contate o suporte.").isVisible());
    const sefin = cartao.getByText("invalid child element 'finNFSe'", { exact: false });
    ok("mensagem da SEFIN escondida antes", !(await sefin.isVisible()));
    await cartao.getByText("Mais detalhes").click();
    ok("mensagem da SEFIN após abrir", await sefin.isVisible());
    ok("código/tentativa", await cartao.getByText(/Código: E1235 · Tentativa 2/).isVisible());
    const href = await cartao.getByRole("link", { name: "Baixar XML enviado" }).getAttribute("href");
    ok("link do XML", href === `/api/notas-fiscais/xml-enviado?id=${rejeitada}`, href);

    const semXml = page.locator(".card", { hasText: "Nº 903/1" });
    await semXml.getByText("Mais detalhes").click();
    ok("sem XML: sem link de download", (await semXml.getByRole("link", { name: "Baixar XML enviado" }).count()) === 0);
    const pendente = page.locator(".card", { hasText: "Nº 904/1" });
    await pendente.getByText("Mais detalhes").click();
    ok(
      "pendente: motivo nos detalhes",
      await pendente.getByText("tempo esgotado ao falar com a SEFIN", { exact: false }).isVisible(),
    );

    const r1 = await page.request.get(`${BASE}${href}`);
    ok("XML enviado 200", r1.status() === 200, String(r1.status()));
    ok("XML enviado conteúdo", (await r1.text()) === XML);
    ok("XML enviado anexo", (r1.headers()["content-disposition"] ?? "").includes("DPS-1-901-enviada.xml"));
    const r2 = await page.request.get(`${BASE}/api/notas-fiscais/xml-enviado?id=${autorizada}`);
    ok("autorizada pelo caminho novo = 404", r2.status() === 404, String(r2.status()));
    const r3 = await page.request.get(`${BASE}/api/notas-fiscais/xml-enviado?id=abc`);
    ok("id inválido = 400", r3.status() === 400, String(r3.status()));
    const anon = await browser.newContext();
    const r4 = await anon.request.get(`${BASE}/api/notas-fiscais/xml-enviado?id=${rejeitada}`, { maxRedirects: 0 });
    ok("sem login não baixa", r4.status() !== 200, String(r4.status()));

    await page.goto(`${BASE}/cobrancas/${cobranca}`, { timeout: 60000 });
    const quadro = page.locator(".card", { hasText: "Nota fiscal" }).locator("div.border-t", { hasText: "Nº 901" });
    ok("cobrança: motivo visível", await quadro.getByText("Estrutura do XML inválida: formato errado.").isVisible());
    ok("cobrança: o que fazer", await quadro.getByText("O que fazer: Contate o suporte.").isVisible());
    await quadro.getByText("Mais detalhes").click();
    ok("cobrança: mensagem da SEFIN", await quadro.getByText("invalid child element 'finNFSe'", { exact: false }).isVisible());
    ok("sem erros de JS", errosJs.length === 0, errosJs.join(" | "));
  } finally {
    await browser.close();
    await limpar();
  }
  console.log(falhas === 0 ? "TUDO OK" : `${falhas} FALHA(S)`);
  process.exitCode = falhas === 0 ? 0 : 1;
}

main().catch(async (e) => {
  console.error(e);
  await limpar();
  process.exitCode = 1;
});
