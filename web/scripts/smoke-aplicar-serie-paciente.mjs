// Smoke test de "aplicar a todas as futuras" numa série em que uma sessão foi
// passada para outro paciente: só andam as sessões do mesmo paciente, e a série
// só muda de dia/horário quando o paciente é o dono dela. Cobre a edição da
// sessão e o arrastar da Agenda. Usuário e dados descartáveis, criados e
// apagados aqui. Rodar com o preview standalone no ar, de dentro de web/:
//   BASE=http://localhost:3100 node --env-file=.env.local scripts/smoke-aplicar-serie-paciente.mjs
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";

const BASE = process.env.BASE ?? "http://localhost:3100";
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const suf = String(Date.now()).slice(-7);
const email = `smoke-aplicar-${suf}@example.invalid`;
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

const somar = (iso, dias) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};
// Segunda-feira de daqui a duas semanas: tudo no futuro.
const segunda = (() => {
  const base = somar(new Date().toISOString().slice(0, 10), 14);
  const dia = new Date(`${base}T00:00:00Z`).getUTCDay();
  return somar(base, dia === 0 ? -6 : 1 - dia);
})();
const [terca, quarta, quinta, sexta] = [1, 2, 3, 4].map((n) => somar(segunda, n));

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

const paciente = async (nome) =>
  falha(await admin.from("Paciente").insert({ owner: userId, nome, valor_sessao: 100 }).select("id").single()).id;

// Série semanal com quatro sessões a partir de `inicio`; `trocadas` são as
// posições que passam para outro paciente, como a edição da sessão faz.
async function criarSerie(nome, inicio, horario, trocadas) {
  const dono = await paciente(`${nome} Dono`);
  const outro = await paciente(`${nome} Outro`);
  const datas = [0, 7, 14, 21].map((d) => somar(inicio, d));
  const id = falha(
    await admin.from("Recorrencia").insert({
      owner: userId, paciente: dono, frequencia: "Semanal", horario, duracao_min: 50,
      tipo_sessao: "Semanal", data_inicio: inicio, gerado_ate: datas.at(-1),
    }).select("id").single(),
  ).id;
  const sessoes = [];
  for (const [i, data] of datas.entries()) {
    sessoes.push(
      falha(
        await admin.from("Sessao").insert({
          owner: userId, paciente: trocadas.includes(i) ? outro : dono, recorrencia_id: id, data, horario,
          duracao_min: 50, tipo_sessao: "Semanal", valor: 100, status: "Marcada", Realizado: false,
        }).select("id").single(),
      ).id,
    );
  }
  return { id, sessoes, datas };
}

// "posição:data hora" de cada uma das quatro sessões criadas.
async function situacao({ sessoes }) {
  const linhas = falha(await admin.from("Sessao").select("id, data, horario").in("id", sessoes));
  return sessoes.map((id) => {
    const s = linhas.find((l) => l.id === id);
    return `${s.data} ${s.horario.slice(0, 5)}`;
  });
}
const serie = async ({ id }) =>
  falha(await admin.from("Recorrencia").select("horario, gerado_ate").eq("id", id).single());
const iguais = (a, b) => JSON.stringify(a) === JSON.stringify(b);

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
        id_user: userId, nome: "Smoke Profissional", email, contato: 11999990006,
        role: "psicologo", aprovado: true, plano: "gestao", crp_conferido: false,
      }),
    );
    const editaDono = await criarSerie("Alfa", terca, "08:00", [2]);
    const editaOutro = await criarSerie("Beta", terca, "10:00", [1, 3]);
    const arrastaDono = await criarSerie("Gama", quarta, "14:00", [1]);
    const arrastaOutro = await criarSerie("Delta", sexta, "09:00", [0, 2]);

    const contexto = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page = await contexto.newPage();
    page.setDefaultTimeout(8000);
    const errosJs = [];
    page.on("pageerror", (e) => errosJs.push(e.message));
    await page.goto(`${BASE}/login`);
    await page.fill('input[name="email"]', email);
    await page.fill('input[name="senha"]', senha);
    await Promise.all([page.waitForURL((x) => !x.pathname.startsWith("/login"), { timeout: 20000 }), page.click('button[type="submit"]')]);

    const editar = async (id, horario) => {
      await page.goto(`${BASE}/sessoes/${id}/editar`, { timeout: 60000 });
      await page.fill("#horario", horario);
      await page.click('button:has-text("Salvar alterações")');
      await Promise.all([
        page.waitForURL(/\/agenda/, { timeout: 60000 }),
        page.click('button:has-text("Sim, aplicar a todas as futuras")'),
      ]);
    };

    const dialogo = page.locator('[role="dialog"]');
    // Mesmo gesto do smoke do arraste (o dragAndDrop do Playwright não serve).
    const arrastar = async (id, dia, hora, horario) => {
      const cartao = page.locator(`[data-grade] [data-sessao="${id}"]`);
      await cartao.hover();
      const origem = await cartao.boundingBox();
      await page.mouse.down();
      await page.mouse.move(origem.x + origem.width / 2 + 8, origem.y + origem.height / 2 + 8, { steps: 4 });
      const destino = page.locator(`[data-grade] [data-dia="${dia}"][data-hora="${hora}"]`);
      await destino.hover();
      await destino.hover();
      await page.mouse.up();
      await dialogo.waitFor();
      await page.fill("#remarcar_horario", horario);
      await dialogo.getByRole("button", { name: "Esta e todas as futuras", exact: true }).click();
      await dialogo.waitFor({ state: "detached", timeout: 60000 });
    };
    const semana = async () => {
      await page.goto(`${BASE}/agenda?visao=semana&data=${segunda}`, { timeout: 60000 });
      await page.waitForLoadState("networkidle");
    };

    await cenario("editar uma sessão do dono da série", async () => {
      const antes = await situacao(editaDono);
      await editar(editaDono.sessoes[0], "07:00");
      const depois = await situacao(editaDono);
      const esperado = antes.map((s, i) => (i === 2 ? s : `${s.slice(0, 10)} 07:00`));
      ok("andam as do dono; a do outro paciente fica", iguais(depois, esperado), depois.join(" | "));
      ok("a série passa para o novo horário", (await serie(editaDono)).horario.startsWith("07:00"));
    });

    await cenario("editar a sessão do outro paciente", async () => {
      const antes = await situacao(editaOutro);
      await editar(editaOutro.sessoes[1], "13:00");
      const depois = await situacao(editaOutro);
      const esperado = antes.map((s, i) => (i === 1 || i === 3 ? `${s.slice(0, 10)} 13:00` : s));
      ok("andam só as dele; as do dono ficam", iguais(depois, esperado), depois.join(" | "));
      const s = await serie(editaOutro);
      ok("a série do dono não muda de horário", s.horario.startsWith("10:00"), s.horario);
    });

    await cenario("arrastar uma sessão do dono da série", async () => {
      const antes = await situacao(arrastaDono);
      await semana();
      await arrastar(arrastaDono.sessoes[0], quinta, 17, "17:00");
      const depois = await situacao(arrastaDono);
      const esperado = antes.map((s, i) => (i === 1 ? s : `${somar(s.slice(0, 10), 1)} 17:00`));
      ok("andam as do dono um dia; a do outro paciente fica", iguais(depois, esperado), depois.join(" | "));
      ok("a série passa para o novo horário", (await serie(arrastaDono)).horario.startsWith("17:00"));
    });

    await cenario("arrastar a sessão do outro paciente", async () => {
      const antes = await situacao(arrastaOutro);
      await semana();
      const serieAntes = await serie(arrastaOutro);
      await arrastar(arrastaOutro.sessoes[0], sexta, 11, "11:00");
      const depois = await situacao(arrastaOutro);
      const esperado = antes.map((s, i) => (i === 0 || i === 2 ? `${s.slice(0, 10)} 11:00` : s));
      ok("andam só as dele; as do dono ficam", iguais(depois, esperado), depois.join(" | "));
      const serieDepois = await serie(arrastaOutro);
      ok("a série do dono não muda",
        serieDepois.horario === serieAntes.horario && serieDepois.gerado_ate === serieAntes.gerado_ate,
        `${serieDepois.horario} ${serieDepois.gerado_ate}`);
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
