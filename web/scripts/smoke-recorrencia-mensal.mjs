// Smoke test das recorrências mensais: o dia 31 não desce depois de um mês curto
// (sessões e despesas) e "todas as futuras" leva a série para o novo dia do mês.
// Usuário e dados descartáveis, criados e apagados aqui.
// Rodar com o preview standalone no ar, de dentro de web/:
//   BASE=http://localhost:3100 node --env-file=.env.local scripts/smoke-recorrencia-mensal.mjs
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";
import { hojeISO } from "../lib/periodo-agenda.js";

const BASE = process.env.BASE ?? "http://localhost:3100";
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const suf = String(Date.now()).slice(-7);
const email = `smoke-mensal-${suf}@example.invalid`;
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

// As datas esperadas são calculadas aqui, sem usar o código que está sendo testado.
const HOJE = new Date(`${hojeISO()}T00:00:00Z`); // o mesmo dia que o app considera
const ANO = HOJE.getUTCFullYear();
const MES = HOJE.getUTCMonth();
const iso = (d) => d.toISOString().slice(0, 10);
const somar = (data, dias) => iso(new Date(new Date(`${data}T00:00:00Z`).getTime() + dias * 86400000));
const ultimoDia = (ano, mes) => new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
const noMes = (ano, mes, dia) => iso(new Date(Date.UTC(ano, mes, Math.min(dia, ultimoDia(ano, mes)))));
const diaDoMesDe = (data, dia) => noMes(Number(data.slice(0, 4)), Number(data.slice(5, 7)) - 1, dia);
const HOJE_ISO = iso(HOJE);
const HORIZONTE = iso(new Date(Date.UTC(ANO, MES + 3, HOJE.getUTCDate())));

// Cursor no fim do mês curto mais recente; início num dia 31 anterior a ele.
let recuo = 1;
while (ultimoDia(ANO, MES - recuo) === 31) recuo += 1;
let recuoInicio = recuo + 1;
while (ultimoDia(ANO, MES - recuoInicio) !== 31) recuoInicio += 1;
const CURSOR_CURTO = noMes(ANO, MES - recuo, 31);
const INICIO_31 = noMes(ANO, MES - recuoInicio, 31);
const ESPERADAS_31 = [];
for (let m = MES - recuo + 1; noMes(ANO, m, 31) <= HORIZONTE; m += 1) ESPERADAS_31.push(noMes(ANO, m, 31));

let userId = null;

async function limpar() {
  try {
    if (userId) {
      for (const tabela of [
        "LancamentoFinanceiro",
        "RecorrenciaDespesa",
        "Sessao",
        "Recorrencia",
        "Paciente",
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

const serie = async (id) =>
  falha(await admin.from("Recorrencia").select("horario, data_inicio, gerado_ate").eq("id", id).single());
const sessoesDaSerie = async (id) =>
  falha(await admin.from("Sessao").select("id, data, horario").eq("recorrencia_id", id).order("data"));
// Em LancamentoFinanceiro a data volta com hora; só o dia interessa.
const datas = (linhas) => linhas.map((l) => l.data.slice(0, 10)).join(" ");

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
    const u = falha(await admin.auth.admin.createUser({ email, password: senha, email_confirm: true }));
    userId = u.user.id;
    falha(
      await admin.from("Usuarios").insert({
        id_user: userId, nome: "Smoke Profissional", email, contato: 11999990004,
        role: "psicologo", aprovado: true, plano: "gestao", crp_conferido: false,
      })
    );
    const paciente = async (nome) =>
      falha(await admin.from("Paciente").insert({ owner: userId, nome, valor_sessao: 100 }).select("id").single()).id;
    const mensal = async (nome, dataInicio, geradoAte) =>
      falha(
        await admin.from("Recorrencia").insert({
          owner: userId, paciente: await paciente(nome), frequencia: "Mensal", horario: "10:00",
          duracao_min: 50, tipo_sessao: "Mensal", data_inicio: dataInicio, gerado_ate: geradoAte,
        }).select("id").single()
      ).id;

    const doDia31 = await mensal("Trinta E Um Smoke", INICIO_31, CURSOR_CURTO);
    const doDia15 = await mensal("Quinze Smoke", noMes(ANO, MES - 2, 15), noMes(ANO, MES - 1, 15));
    const despesa = falha(
      await admin.from("RecorrenciaDespesa").insert({
        owner: userId, descricao: "Aluguel Smoke", valor: 10, frequencia: "Mensal",
        data_inicio: INICIO_31, gerado_ate: CURSOR_CURTO,
      }).select("id").single()
    ).id;

    const contexto = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page = await contexto.newPage();
    page.setDefaultTimeout(8000);
    const errosJs = [];
    page.on("pageerror", (e) => errosJs.push(e.message));

    await page.goto(`${BASE}/login`);
    await page.fill('input[name="email"]', email);
    await page.fill('input[name="senha"]', senha);
    await Promise.all([page.waitForURL((x) => !x.pathname.startsWith("/login"), { timeout: 20000 }), page.click('button[type="submit"]')]);

    await cenario("geração de sessões do dia 31", async () => {
      await page.goto(`${BASE}/agenda?visao=semana`, { timeout: 60000 });
      const geradas = await sessoesDaSerie(doDia31);
      ok(
        "sessões do dia 31 caem no último dia de cada mês",
        datas(geradas) === ESPERADAS_31.join(" "),
        `cursor ${CURSOR_CURTO}: ${datas(geradas)}`
      );
      ok("cursor fica na última data gerada", (await serie(doDia31)).gerado_ate === ESPERADAS_31.at(-1));
    });

    await cenario("geração de despesas do dia 31", async () => {
      await page.goto(`${BASE}/financeiro`, { timeout: 60000 });
      const lancados = falha(
        await admin.from("LancamentoFinanceiro").select("data").eq("recorrencia_despesa_id", despesa).order("data"),
      );
      ok("despesas do dia 31 caem no último dia de cada mês", datas(lancados) === ESPERADAS_31.join(" "), datas(lancados));
    });

    await cenario("editar sessão mensal com 'todas as futuras'", async () => {
      const alvo = (await sessoesDaSerie(doDia31)).find((s) => s.data > HOJE_ISO);
      const dataNova = diaDoMesDe(alvo.data, 15);
      await page.goto(`${BASE}/sessoes/${alvo.id}/editar`);
      await page.fill("#data", dataNova);
      await page.click('button:has-text("Salvar alterações")');
      await Promise.all([
        page.waitForURL(/\/agenda/, { timeout: 60000 }),
        page.click('button:has-text("Sim, aplicar a todas as futuras")'),
      ]);
      const futuras = (await sessoesDaSerie(doDia31)).filter((s) => s.data >= dataNova);
      ok(
        "todas as futuras vão para o dia 15, inclusive a de um mês curto",
        futuras.length > 1 && futuras.every((s) => s.data.endsWith("-15")),
        datas(futuras)
      );
      const depois = await serie(doDia31);
      ok("a série passa a ser do dia 15", depois.data_inicio === dataNova, depois.data_inicio);
      ok("cursor no dia 15", depois.gerado_ate === futuras.at(-1).data, depois.gerado_ate);
    });

    await cenario("arrastar sessão mensal para o dia 29", async () => {
      const antes = await sessoesDaSerie(doDia15);
      const alvo = antes.find((s) => s.data > HOJE_ISO);
      const dataNova = diaDoMesDe(alvo.data, 29);
      const dia = Number(dataNova.slice(8, 10));
      const diaDaSemana = new Date(`${alvo.data}T00:00:00Z`).getUTCDay();
      const segunda = somar(alvo.data, diaDaSemana === 0 ? -6 : 1 - diaDaSemana);
      const destino = segunda === alvo.data ? somar(segunda, 1) : segunda;

      await page.goto(`${BASE}/agenda?visao=semana&data=${alvo.data}`, { timeout: 60000 });
      const cartao = page.locator(`[data-grade] [data-sessao="${alvo.id}"]`);
      await cartao.hover();
      const origem = await cartao.boundingBox();
      await page.mouse.down();
      await page.mouse.move(origem.x + origem.width / 2 + 8, origem.y + origem.height / 2 + 8, { steps: 4 });
      const celula = page.locator(`[data-grade] [data-dia="${destino}"][data-hora="14"]`);
      await celula.hover();
      await celula.hover();
      await page.mouse.up();
      const dialogo = page.locator('[role="dialog"]');
      await dialogo.waitFor();
      await page.fill("#remarcar_data", dataNova);
      await dialogo.getByRole("button", { name: "Esta e todas as futuras", exact: true }).click();
      await dialogo.waitFor({ state: "detached", timeout: 60000 });

      const futuras = (await sessoesDaSerie(doDia15)).filter((s) => s.data >= dataNova);
      const erradas = futuras.filter((s) => s.data !== diaDoMesDe(s.data, dia));
      ok(`todas as futuras vão para o dia ${dia} (ou fim do mês)`, futuras.length > 1 && erradas.length === 0, datas(futuras));
      const depois = await serie(doDia15);
      ok("a série guarda o novo dia", depois.data_inicio === dataNova, depois.data_inicio);
      ok("cursor acompanha a última sessão", depois.gerado_ate === futuras.at(-1).data, depois.gerado_ate);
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
