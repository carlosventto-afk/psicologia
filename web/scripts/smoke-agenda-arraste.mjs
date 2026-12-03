// Smoke test da Agenda semanal: arrastar atendimento para outro dia/horário e
// remarcar série ("todas as futuras"), com usuário e dados descartáveis
// (criados e apagados aqui).
// Rodar com o preview standalone no ar, de dentro de web/:
//   BASE=http://localhost:3100 node --env-file=.env.local scripts/smoke-agenda-arraste.mjs
import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";

const BASE = process.env.BASE ?? "http://localhost:3100";
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const suf = String(Date.now()).slice(-7);
const email = `smoke-arraste-${suf}@example.invalid`;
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

const sessao = async (id) => falha(await admin.from("Sessao").select("data, horario, Realizado").eq("id", id).single());
const serie = async (id) => falha(await admin.from("Recorrencia").select("horario, gerado_ate").eq("id", id).single());
const sessoesDaSerie = async (id) =>
  falha(await admin.from("Sessao").select("id, data, horario").eq("recorrencia_id", id).order("data"));
const resumo = (s) => `${s.data} ${s.horario.slice(0, 5)}`;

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
        id_user: userId, nome: "Smoke Profissional", email, contato: 11999990003,
        role: "psicologo", aprovado: true, plano: "gestao", crp_conferido: false,
      })
    );
    const paciente = async (nome) =>
      falha(await admin.from("Paciente").insert({ owner: userId, nome, valor_sessao: 100 }).select("id").single()).id;
    const pSerie = await paciente("Serie Smoke");
    const pAvulso = await paciente("Avulso Smoke");
    const pFeito = await paciente("Realizado Smoke");

    const rec = falha(
      await admin.from("Recorrencia").insert({
        owner: userId, paciente: pSerie, frequencia: "Semanal", horario: "10:30", duracao_min: 50,
        tipo_sessao: "Semanal", data_inicio: terca, gerado_ate: terca,
      }).select("id").single()
    ).id;
    const novaSessao = async (campos) =>
      falha(
        await admin.from("Sessao").insert({
          owner: userId, duracao_min: 50, valor: 100, status: "Marcada", Realizado: false, ...campos,
        }).select("id").single()
      ).id;
    const daSerie = await novaSessao({ paciente: pSerie, data: terca, horario: "10:30", tipo_sessao: "Semanal", recorrencia_id: rec });
    const avulsa = await novaSessao({ paciente: pAvulso, data: quarta, horario: "15:00", tipo_sessao: "Avulso" });
    const feita = await novaSessao({
      paciente: pFeito, data: quinta, horario: "09:00", tipo_sessao: "Avulso", status: "Realizada", Realizado: true,
    });

    const contexto = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const page = await contexto.newPage();
    page.setDefaultTimeout(8000);
    const errosJs = [];
    page.on("pageerror", (e) => errosJs.push(e.message));

    await page.goto(`${BASE}/login`);
    await page.fill('input[name="email"]', email);
    await page.fill('input[name="senha"]', senha);
    await Promise.all([page.waitForURL((x) => !x.pathname.startsWith("/login"), { timeout: 20000 }), page.click('button[type="submit"]')]);

    const semana = async (data) => page.goto(`${BASE}/agenda?visao=semana&data=${data}`);
    const celula = (dia, hora) => `[data-grade] [data-dia="${dia}"][data-hora="${hora}"]`;
    const cartao = (id) => `[data-grade] [data-sessao="${id}"]`;
    const dialogo = page.locator('[role="dialog"]');
    const botao = (nome) => dialogo.getByRole("button", { name: nome, exact: true });
    // Gesto de gente: move uns pixels (o arraste começa) e só depois vai ao
    // destino. O dragAndDrop do Playwright rola a página entre o clique e o
    // primeiro movimento, e aí o Chrome não inicia o arraste.
    const arrastar = async (id, dia, hora) => {
      await page.locator(cartao(id)).hover();
      const origem = await page.locator(cartao(id)).boundingBox();
      await page.mouse.down();
      await page.mouse.move(origem.x + origem.width / 2 + 8, origem.y + origem.height / 2 + 8, { steps: 4 });
      const destino = page.locator(celula(dia, hora));
      await destino.hover();
      await destino.hover();
      await page.mouse.up();
    };
    const confirmar = async (nome) => {
      const inicio = Date.now();
      await botao(nome).click();
      await dialogo.waitFor({ state: "detached", timeout: 60000 });
      console.log(`     '${nome}' levou ${((Date.now() - inicio) / 1000).toFixed(1)} s`);
    };

    // A primeira visita gera as próximas ocorrências da série.
    await semana(segunda);

    await cenario("editar com 'todas as futuras'", async () => {
      const ocorrencias = await sessoesDaSerie(rec);
      // quarta ocorrência: as três primeiras ficam para os cenários de arraste
      const alvo = ocorrencias[3];
      const antes = await serie(rec);
      await page.goto(`${BASE}/sessoes/${alvo.id}/editar`);
      await page.fill("#data", somar(alvo.data, 1));
      await page.fill("#horario", "08:00");
      await page.click('button:has-text("Salvar alterações")');
      await Promise.all([
        page.waitForURL(/\/agenda/),
        page.click('button:has-text("Sim, aplicar a todas as futuras")'),
      ]);
      const depois = await serie(rec);
      ok("editar a série troca o horário da recorrência", depois.horario.startsWith("08:00"), depois.horario);
      ok(
        "editar a série desloca o cursor de geração",
        depois.gerado_ate === somar(antes.gerado_ate, 1),
        `${antes.gerado_ate} -> ${depois.gerado_ate}`
      );
    });

    await cenario("grade semanal", async () => {
      await semana(segunda);
      await page.locator(celula(quarta, 15)).waitFor();
      ok("cartão aparece na linha da sua hora", (await page.locator(`${celula(quarta, 15)} [data-sessao="${avulsa}"]`).count()) === 1);
      ok("atendimento realizado não é arrastável", (await page.getAttribute(cartao(feita), "draggable")) === "false");
      ok("atendimento marcado é arrastável", (await page.getAttribute(cartao(avulsa), "draggable")) === "true");

      await arrastar(feita, sexta, 13);
      ok("arrastar um realizado não abre confirmação", (await dialogo.count()) === 0);

      await arrastar(avulsa, quarta, 15);
      ok("soltar no mesmo lugar não abre confirmação", (await dialogo.count()) === 0);
    });

    await cenario("avulso para outro dia", async () => {
      await semana(segunda);
      await arrastar(avulsa, sexta, 11);
      await dialogo.waitFor();
      ok(
        "confirmação vem com o dia e a hora de destino",
        (await page.inputValue("#remarcar_data")) === sexta && (await page.inputValue("#remarcar_horario")) === "11:00"
      );
      await confirmar("Voltar");
      ok("'Voltar' não altera nada", resumo(await sessao(avulsa)) === `${quarta} 15:00`);

      await arrastar(avulsa, sexta, 11);
      await confirmar("Remarcar");
      const s = await sessao(avulsa);
      ok("avulso remarcado para outro dia", resumo(s) === `${sexta} 11:00`, resumo(s));
      await page.locator(`${celula(sexta, 11)} [data-sessao="${avulsa}"]`).waitFor();
      ok("cartão muda de lugar sem recarregar", true);
    });

    await cenario("mesmo dia, outro horário", async () => {
      await semana(segunda);
      await arrastar(avulsa, sexta, 16);
      await dialogo.waitFor();
      await page.fill("#remarcar_horario", "16:45");
      await confirmar("Remarcar");
      const s = await sessao(avulsa);
      ok("horário ajustado na confirmação é o gravado", resumo(s) === `${sexta} 16:45`, resumo(s));
    });

    await cenario("série, só esta", async () => {
      await semana(segunda);
      const antes = await serie(rec);
      await arrastar(daSerie, quarta, 14);
      await dialogo.waitFor();
      ok("sugere os minutos originais", (await page.inputValue("#remarcar_horario")) === "14:30");
      await confirmar("Só esta sessão");
      const s = await sessao(daSerie);
      const depois = await serie(rec);
      ok("só a sessão arrastada muda", resumo(s) === `${quarta} 14:30`, resumo(s));
      ok("a recorrência fica como estava", depois.horario === antes.horario && depois.gerado_ate === antes.gerado_ate);
    });

    await cenario("série, todas as futuras", async () => {
      const proximaTerca = somar(terca, 7);
      await semana(somar(segunda, 7));
      const antes = await serie(rec);
      const todas = await sessoesDaSerie(rec);
      const alvo = todas.find((s) => s.data === proximaTerca);
      const futuras = todas.filter((s) => s.data >= proximaTerca);
      await arrastar(alvo.id, somar(quinta, 7), 17);
      await dialogo.waitFor();
      await page.fill("#remarcar_horario", "17:15");
      await confirmar("Esta e todas as futuras");

      const depoisSessoes = await sessoesDaSerie(rec);
      const porId = new Map(depoisSessoes.map((s) => [s.id, s]));
      const erradas = futuras.filter((s) => {
        const nova = porId.get(s.id);
        return nova.data !== somar(s.data, 2) || !nova.horario.startsWith("17:15");
      });
      ok("todas as futuras andam 2 dias e vão para o novo horário", erradas.length === 0, `${erradas.length} de ${futuras.length} fora`);
      const depois = await serie(rec);
      ok("recorrência fica com o novo horário", depois.horario.startsWith("17:15"), depois.horario);
      ok("cursor de geração acompanha", depois.gerado_ate === somar(antes.gerado_ate, 2), `${antes.gerado_ate} -> ${depois.gerado_ate}`);
    });

    await cenario("sessão realizada enquanto a tela estava aberta", async () => {
      await semana(segunda);
      await page.locator(cartao(avulsa)).waitFor();
      falha(await admin.from("Sessao").update({ Realizado: true, status: "Realizada" }).eq("id", avulsa));
      const antes = await sessao(avulsa);
      await arrastar(avulsa, quinta, 12);
      await botao("Remarcar").click();
      await dialogo.getByText("já foi registrada como realizada").waitFor();
      ok("mostra o erro na confirmação e não altera", resumo(await sessao(avulsa)) === resumo(antes));
    });

    await cenario("celular", async () => {
      await page.setViewportSize({ width: 375, height: 812 });
      await semana(somar(segunda, 7));
      ok("grade por hora fica escondida no celular", (await page.locator("[data-grade]").isVisible()) === false);
      ok("lista de cartões continua no celular", (await page.locator("[data-lista] >> text=Serie Smoke").first().isVisible()) === true);
      const sobra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      ok("sem rolagem horizontal da página a 375px", sobra <= 0, String(sobra));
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
