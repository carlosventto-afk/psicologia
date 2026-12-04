// Smoke test do "hoje" depois das 21h em Brasília, quando em UTC já é amanhã.
// Sobe o próprio preview (build standalone) com o relógio do servidor em 21h30
// de Brasília e o do navegador igual. Usuário e dados descartáveis, criados e
// apagados aqui. Depois de `npm run build` e da cópia dos estáticos, de web/:
//   node --env-file=.env.local scripts/smoke-hoje-brasilia.mjs
import { spawn } from "node:child_process";
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";
import { formatarRotuloPeriodo } from "../lib/periodo-agenda.js";

const PORTA = 3101;
const BASE = `http://localhost:${PORTA}`;
const DIA_MS = 24 * 60 * 60 * 1000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

// O último 00:30 UTC que já passou: 21h30 da véspera em Brasília. No passado,
// para o login não parecer vencido ao servidor.
const real = new Date();
let instante = Date.UTC(real.getUTCFullYear(), real.getUTCMonth(), real.getUTCDate(), 0, 30);
if (instante > real.getTime()) instante -= DIA_MS;
const HOJE = iso(instante - DIA_MS); // dia em Brasília
const AMANHA = iso(instante); // dia em UTC

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const suf = String(Date.now()).slice(-7);
const email = `smoke-hoje-${suf}@example.invalid`;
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
let consultorio = null; // o recibo exige o consultório do paciente

async function limpar() {
  try {
    if (userId) {
      for (const tabela of ["Recibo", "Sessao", "Recorrencia", "PacienteResponsavelFinanceiro", "ResponsavelFinanceiro", "Paciente", "Consultorio"]) {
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

async function subirPreview() {
  // Outro servidor na porta responderia no lugar deste, sem o relógio falso.
  const ocupada = await fetch(`${BASE}/login`).then(() => true, () => false);
  if (ocupada) throw new Error(`A porta ${PORTA} já está em uso.`);
  const servidor = spawn(process.execPath, ["--require", "./scripts/relogio-falso.cjs", ".next/standalone/server.js"], {
    env: {
      ...process.env,
      PORT: String(PORTA),
      HOSTNAME: "localhost",
      SUPABASE_SERVICE_ROLE_KEY: "invalida",
      AGORA_FALSA: new Date(instante).toISOString(),
    },
    stdio: "ignore",
  });
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${BASE}/login`)).ok) return servidor;
    } catch {
      // ainda subindo
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  servidor.kill();
  throw new Error("O preview não respondeu.");
}

// Um cenário que quebra não impede os seguintes.
async function cenario(nome, fn) {
  try {
    await fn();
  } catch (e) {
    ok(`${nome}: cenário completo`, false, e.message.split("\n")[0]);
  }
}

const paciente = async (nome) =>
  falha(
    await admin.from("Paciente").insert({ owner: userId, nome, documento: "recibo", valor_sessao: 100, consultorio }).select("id").single(),
  ).id;
const sessao = async (campos) =>
  falha(
    await admin.from("Sessao").insert({
      owner: userId, duracao_min: 50, valor: 100, status: "Marcada", Realizado: false, ...campos,
    }).select("id").single(),
  ).id;

async function main() {
  console.log(`Relógio: 21h30 de ${HOJE} em Brasília (em UTC já é ${AMANHA}).`);
  let servidor = null;
  let browser = null;
  try {
    servidor = await subirPreview();
    browser = await chromium.launch();
    userId = falha(await admin.auth.admin.createUser({ email, password: senha, email_confirm: true })).user.id;
    falha(
      await admin.from("Usuarios").insert({
        id_user: userId, nome: "Smoke Profissional", email, contato: 11999990007,
        role: "psicologo", aprovado: true, plano: "gestao", crp_conferido: false,
      }),
    );
    consultorio = falha(await admin.from("Consultorio").insert({ owner: userId, nome: "Sala Smoke" }).select("id").single()).id;
    const alfa = await paciente("Alfa Smoke");
    const beta = await paciente("Beta Smoke");
    const serial = await paciente("Serie Smoke");
    const deHoje = await sessao({ paciente: alfa, data: HOJE, horario: "22:00" });
    await sessao({ paciente: beta, data: HOJE, horario: "22:10" });
    await sessao({ paciente: beta, data: iso(instante - 8 * DIA_MS), horario: "10:00", status: "Realizada", Realizado: true });
    const serie = falha(
      await admin.from("Recorrencia").insert({
        owner: userId, paciente: serial, frequencia: "Semanal", horario: "08:00", duracao_min: 50,
        tipo_sessao: "Semanal", data_inicio: HOJE, gerado_ate: HOJE,
      }).select("id").single(),
    ).id;
    const daSerie = await sessao({ paciente: serial, data: HOJE, horario: "08:00", recorrencia_id: serie });

    const contexto = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page = await contexto.newPage();
    page.setDefaultTimeout(10000);
    const errosJs = [];
    page.on("pageerror", (e) => errosJs.push(e.message));
    await page.clock.setFixedTime(new Date(instante));
    const abrir = async (caminho) => {
      await page.goto(`${BASE}${caminho}`, { timeout: 60000 });
      await page.waitForLoadState("networkidle");
    };
    await abrir("/login");
    await page.fill('input[name="email"]', email);
    await page.fill('input[name="senha"]', senha);
    await Promise.all([page.waitForURL((x) => !x.pathname.startsWith("/login"), { timeout: 20000 }), page.click('button[type="submit"]')]);

    await cenario("Agenda", async () => {
      await abrir("/agenda");
      const rotulo = formatarRotuloPeriodo("dia", HOJE, HOJE, HOJE);
      ok("a Agenda abre no dia de hoje", (await page.locator("main").innerText()).includes(rotulo), rotulo);
      const href = await page.getByRole("link", { name: "Hoje", exact: true }).getAttribute("href");
      ok("o botão Hoje leva ao dia de hoje", href.includes(`data=${HOJE}`), href);
    });

    await cenario("Conflitos", async () => {
      await abrir("/agenda/conflitos");
      ok("o conflito de hoje continua na lista", (await page.locator(`a[href*="data=${HOJE}"]`).count()) > 0);
    });

    await cenario("Lista de pacientes", async () => {
      await abrir("/pacientes");
      ok("a sessão de hoje ainda é a próxima", (await page.locator("main").innerText()).includes(`Próxima sessão: ${HOJE} 22:00`));
    });

    await cenario("Recebimento", async () => {
      await abrir(`/sessoes/${deHoje}/receber`);
      const data = await page.inputValue("#data_recebimento");
      ok("a data do recebimento vem como hoje", data === HOJE, data);
    });

    await cenario("Recibo", async () => {
      await abrir("/recibos");
      await page.getByRole("button", { name: "Gerar recibo" }).first().click();
      await page.getByText("Nenhuma sessão disponível para recibo").waitFor({ timeout: 30000 });
      const recibos = falha(await admin.from("Recibo").select("data_emissao").eq("owner", userId));
      ok("o recibo sai com a data de hoje", recibos.length === 1 && recibos[0].data_emissao === HOJE,
        recibos.map((r) => r.data_emissao).join(" "));
    });

    await cenario("Recorrências", async () => {
      await abrir("/recorrencias");
      const cartao = page.locator(".card", { hasText: "Serie Smoke" });
      await cartao.getByRole("button", { name: "Cancelar recorrência" }).click();
      await cartao.waitFor({ state: "detached", timeout: 60000 });
      const restou = falha(await admin.from("Sessao").select("id").eq("id", daSerie));
      ok("cancelar a recorrência inclui a sessão de hoje", restou.length === 0);
    });

    ok("nenhum erro de JavaScript na página", errosJs.length === 0, errosJs.join(" | "));
  } finally {
    await browser?.close();
    servidor?.kill();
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
