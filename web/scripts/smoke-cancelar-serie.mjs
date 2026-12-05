// Smoke test de "Cancelar esta e todas as futuras": vale da sessão escolhida em
// diante, mesmo com data passada. O botão da tela de Recorrências segue valendo
// de hoje. Usuário e dados descartáveis, criados e apagados aqui.
// Rodar com o preview standalone no ar, de dentro de web/:
//   BASE=http://localhost:3100 node --env-file=.env.local scripts/smoke-cancelar-serie.mjs
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";
import { hojeISO } from "../lib/periodo-agenda.js";

const BASE = process.env.BASE ?? "http://localhost:3100";
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const suf = String(Date.now()).slice(-7);
const email = `smoke-cancelar-${suf}@example.invalid`;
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

const HOJE = hojeISO(); // o mesmo dia que o app considera
const somar = (data, dias) => new Date(new Date(`${data}T00:00:00Z`).getTime() + dias * 86400000).toISOString().slice(0, 10);

let userId = null;

async function limpar() {
  try {
    if (userId) {
      for (const tabela of ["Sessao", "Recorrencia", "Paciente"]) {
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

// Cria uma série semanal com uma sessão em cada deslocamento (em dias, a partir de hoje).
async function criarSerie(nome, deslocamentos, realizadas = []) {
  const paciente = falha(
    await admin.from("Paciente").insert({ owner: userId, nome, valor_sessao: 100 }).select("id").single(),
  ).id;
  const serie = falha(
    await admin.from("Recorrencia").insert({
      owner: userId, paciente, frequencia: "Semanal", horario: "10:00", duracao_min: 50, tipo_sessao: "Semanal",
      data_inicio: somar(HOJE, deslocamentos[0]), gerado_ate: somar(HOJE, deslocamentos.at(-1)),
    }).select("id").single(),
  ).id;
  const ids = {};
  for (const d of deslocamentos) {
    const feita = realizadas.includes(d);
    ids[d] = falha(
      await admin.from("Sessao").insert({
        owner: userId, paciente, recorrencia_id: serie, data: somar(HOJE, d), horario: "10:00", duracao_min: 50,
        tipo_sessao: "Semanal", valor: 100, status: feita ? "Realizada" : "Marcada", Realizado: feita,
      }).select("id").single(),
    ).id;
  }
  return { serie, ids };
}

// Passa uma única sessão da série para outro paciente, como a edição da sessão faz.
async function trocarPaciente({ ids }, deslocamento, nome) {
  const paciente = falha(
    await admin.from("Paciente").insert({ owner: userId, nome, valor_sessao: 100 }).select("id").single(),
  ).id;
  falha(await admin.from("Sessao").update({ paciente }).eq("id", ids[deslocamento]));
}

// Quais dos deslocamentos criados ainda existem como sessão.
async function restantes({ ids }) {
  const linhas = falha(await admin.from("Sessao").select("id").in("id", Object.values(ids)));
  const vivos = new Set(linhas.map((l) => l.id));
  return Object.keys(ids).map(Number).filter((d) => vivos.has(ids[d])).sort((a, b) => a - b).join(" ");
}
const ativa = async ({ serie }) =>
  falha(await admin.from("Recorrencia").select("ativa").eq("id", serie).single()).ativa;

async function main() {
  const browser = await chromium.launch();
  try {
    const u = falha(await admin.auth.admin.createUser({ email, password: senha, email_confirm: true }));
    userId = u.user.id;
    falha(
      await admin.from("Usuarios").insert({
        id_user: userId, nome: "Smoke Profissional", email, contato: 11999990005,
        role: "psicologo", aprovado: true, plano: "gestao", crp_conferido: false,
      }),
    );
    // -10 já realizada; -17 é a escolhida no primeiro cenário.
    const passada = await criarSerie("Passada Smoke", [-24, -17, -10, -3, 4, 11], [-10]);
    const futura = await criarSerie("Futura Smoke", [-3, 4, 11, 18]);
    const pelaLista = await criarSerie("Lista Smoke", [-10, -3, 4, 11]);
    const comTroca = await criarSerie("Dona Smoke", [-3, 4, 11, 18]);
    await trocarPaciente(comTroca, 11, "Visita Smoke");
    const naTrocada = await criarSerie("Titular Smoke", [-3, 4, 11, 18]);
    await trocarPaciente(naTrocada, 4, "Encaixe Smoke");
    const listaComTroca = await criarSerie("Agenda Smoke", [-3, 4, 11]);
    await trocarPaciente(listaComTroca, 4, "Hospede Smoke");

    const contexto = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page = await contexto.newPage();
    page.setDefaultTimeout(8000);
    const errosJs = [];
    page.on("pageerror", (e) => errosJs.push(e.message));

    await page.goto(`${BASE}/login`);
    await page.fill('input[name="email"]', email);
    await page.fill('input[name="senha"]', senha);
    await Promise.all([page.waitForURL((x) => !x.pathname.startsWith("/login"), { timeout: 20000 }), page.click('button[type="submit"]')]);

    const cancelarDaqui = async (id) => {
      await page.goto(`${BASE}/sessoes/${id}/editar`, { timeout: 60000 });
      await page.getByRole("button", { name: "Cancelar esta sessão", exact: true }).click();
      await Promise.all([
        page.waitForURL(/\/agenda/, { timeout: 60000 }),
        page.getByRole("button", { name: "Cancelar esta e todas as futuras", exact: true }).click(),
      ]);
    };

    await cenario("a partir de uma sessão passada", async () => {
      await cancelarDaqui(passada.ids[-17]);
      const sobrou = await restantes(passada);
      ok("apaga a escolhida e as seguintes; ficam a anterior e a realizada", sobrou === "-24 -10", `sobraram: ${sobrou}`);
      ok("a série fica desativada", (await ativa(passada)) === false);
    });

    await cenario("a partir de uma sessão futura", async () => {
      await cancelarDaqui(futura.ids[11]);
      const sobrou = await restantes(futura);
      ok("não apaga o que vem antes da escolhida", sobrou === "-3 4", `sobraram: ${sobrou}`);
    });

    await cenario("série com uma sessão de outro paciente", async () => {
      await cancelarDaqui(comTroca.ids[4]);
      const sobrou = await restantes(comTroca);
      ok("não apaga a sessão do outro paciente", sobrou === "-3 11", `sobraram: ${sobrou}`);
      ok("a série do paciente cancelado fica desativada", (await ativa(comTroca)) === false);
    });

    await cenario("a partir da sessão do outro paciente", async () => {
      await cancelarDaqui(naTrocada.ids[4]);
      const sobrou = await restantes(naTrocada);
      ok("apaga só as dele; as do dono da série ficam", sobrou === "-3 11 18", `sobraram: ${sobrou}`);
      ok("a série do dono continua ativa", (await ativa(naTrocada)) === true);
    });

    await cenario("Recorrências com sessão de outro paciente", async () => {
      await page.goto(`${BASE}/recorrencias`, { timeout: 60000 });
      const cartao = page.locator(".card", { hasText: "Agenda Smoke" });
      await cartao.getByRole("button", { name: "Cancelar recorrência" }).click();
      await cartao.waitFor({ state: "detached", timeout: 60000 });
      const sobrou = await restantes(listaComTroca);
      ok("a sessão do outro paciente fica", sobrou === "-3 4", `sobraram: ${sobrou}`);
    });

    await cenario("pela tela de Recorrências", async () => {
      await page.goto(`${BASE}/recorrencias`, { timeout: 60000 });
      const cartao = page.locator(".card", { hasText: "Lista Smoke" });
      await cartao.getByRole("button", { name: "Cancelar recorrência" }).click();
      await cartao.waitFor({ state: "detached", timeout: 60000 });
      const sobrou = await restantes(pelaLista);
      ok("continua valendo de hoje em diante", sobrou === "-10 -3", `sobraram: ${sobrou}`);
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
