# Competência lembrada nas telas de cobrança e sessões — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Um mês ("competência") escolhido uma vez fica lembrado e filtra Cobranças, Nova cobrança e as listas de sessões/cobranças do cadastro do paciente.

**Architecture:** Cookie `mes_trabalho` gravado por uma Server Action; as páginas (server components) leem o cookie, aplicam o filtro e mostram uma barra cliente `CompetenciaBar`. A regra de qual mês vale e o filtro de sessões são funções puras em `web/lib/cobranca.js`, testadas com `node --test`.

**Tech Stack:** Next.js 16.2 (App Router, Server Actions, `cookies()` de `next/headers`), React 19, Supabase (só leitura, sem migration), `node:test`, Playwright (smoke).

**Spec:** `docs/superpowers/specs/2026-12-21-mes-de-trabalho-design.md`

## Global Constraints

- Cookie `mes_trabalho` com valor `AAAA-MM`; sem cookie = todos os meses. Vale por navegador, 1 ano, sem migration.
- Cookie `httpOnly`, `sameSite: "lax"`, `path: "/"`, `maxAge` de 1 ano (`secure` só em produção).
- Mês efetivo: `?mes=AAAA-MM` na URL > cookie > todos. `?mes=todos` força todos. Mês inválido é ignorado.
- Sessões filtram pela data da sessão; cobranças pela regra existente `cobrancaNoMes`.
- Rótulo na tela: "Competência". Textos em pt-BR. "Ver todos" apaga o cookie.
- Fora do escopo: Agenda, Financeiro, Notas fiscais, guardar no banco, "Competência da nota" de NFS-e.
- `web/AGENTS.md`: este Next tem mudanças incompatíveis; ler `web/node_modules/next/dist/docs/01-app/03-api-reference/04-functions/cookies.md` antes de usar `cookies()`.
- Verificar em build + preview (standalone), nunca no dev server. Testes de lógica: `node --test lib/cobranca.test.mjs` dentro de `web/`.
- Commits em conventional commits, um por assunto, terminando com `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Nada de push.
- Dados de teste só fictícios (o repositório é público).

## Review Focus

1. Cookie adulterado (`mes_trabalho=lixo`, `2026-13`, `9999-01`) → ignorado, tela mostra tudo (Task 1: teste de `mesEfetivo`).
2. `?mes=` repetido na URL (Next entrega array) → ignorado, vale o cookie (Task 1).
3. Sessões em 30/11 e 01/12 caem cada uma no seu mês, sem depender de fuso (Task 1: `sessaoNoMes`).
4. Mês escolhido sem nenhum item, havendo itens em outros meses → a tela diz que é o filtro ("Nenhuma sessão em Setembro/2026") e oferece "Ver todos", em vez de "Nenhuma sessão registrada" (Task 4: smoke).
5. Chegar por link com `?mes=` diferente do cookie (o "Ver cobranças" do "Gerar todas") e trocar o mês na barra → a barra vence e o `mes` some da URL (Task 4: smoke).

---

## File Structure

- `web/lib/cobranca.js` (modificar): funções puras de competência.
- `web/lib/cobranca.test.mjs` (modificar): testes delas.
- `web/lib/competencia.js` (criar): `competenciaAtual(paramMes)`, leitura do cookie no servidor.
- `web/lib/actions/competencia.js` (criar): Server Action `definirCompetencia`.
- `web/components/CompetenciaBar.js` (criar): barra cliente.
- `web/app/(app)/(gestao)/cobrancas/page.js`, `.../cobrancas/nova/page.js` (modificar).
- `web/app/(app)/(gestao)/pacientes/[id]/page.js`, `.../pacientes/[id]/receber/page.js` (modificar).
- `web/scripts/smoke-competencia-lembrada.mjs` (criar): smoke no navegador.
- `docs/backlog.md` (modificar): registrar o item.

---

### Task 1: Regras puras da competência

**Files:**
- Modify: `web/lib/cobranca.js` (junto de `mesFiltroValido`, `cobrancaNoMes`)
- Test: `web/lib/cobranca.test.mjs`

**Interfaces:**
- Produces (exports de `web/lib/cobranca.js`):
  - `COOKIE_COMPETENCIA = "mes_trabalho"`
  - `mesEfetivo({ param, cookie }) -> string | null` — `param`/`cookie` são o `?mes=` e o valor do cookie (qualquer tipo; não-string conta como ausente). Retorna `"AAAA-MM"` ou `null` (= todos).
  - `sessaoNoMes(sessao: { data?: string }, mes: string | null) -> boolean` — `mes` nulo = sempre `true`.
  - `intervaloDaCompetencia(mes: "AAAA-MM") -> { inicio: "AAAA-MM-01", fim: "<primeiro dia do mês seguinte>" }` — mesmo formato de `intervaloDoMes`.
  - `rotuloCompetencia(mes: "AAAA-MM") -> string`, ex.: `"Dezembro/2026"`.
  - `resumoCompetencia({ mes, qtd, total?, substantivo: [singular, plural] }) -> string`.

- [ ] **Step 1: Escrever os testes que falham** em `web/lib/cobranca.test.mjs` (importar as 5 funções novas):

```js
test("mesEfetivo: URL vence o cookie, cookie vence o vazio", () => {
  assert.equal(mesEfetivo({ param: "2026-11", cookie: "2026-10" }), "2026-11");
  assert.equal(mesEfetivo({ param: undefined, cookie: "2026-10" }), "2026-10");
  assert.equal(mesEfetivo({ param: undefined, cookie: undefined }), null);
});
test("mesEfetivo: ?mes=todos força todos mesmo com cookie", () => {
  assert.equal(mesEfetivo({ param: "todos", cookie: "2026-10" }), null);
});
test("mesEfetivo: valores inválidos são ignorados", () => {
  assert.equal(mesEfetivo({ param: "lixo", cookie: "2026-10" }), "2026-10");
  assert.equal(mesEfetivo({ param: ["2026-11", "2026-12"], cookie: "2026-10" }), "2026-10");
  assert.equal(mesEfetivo({ param: undefined, cookie: "2026-13" }), null);
  assert.equal(mesEfetivo({ param: undefined, cookie: "9999-01" }), null);
});
test("sessaoNoMes: usa a data da sessão, sem fuso", () => {
  assert.equal(sessaoNoMes({ data: "2026-11-30" }, "2026-12"), false);
  assert.equal(sessaoNoMes({ data: "2026-12-01" }, "2026-12"), true);
  assert.equal(sessaoNoMes({ data: "2026-12-31" }, "2026-12"), true);
  assert.equal(sessaoNoMes({ data: null }, "2026-12"), false);
  assert.equal(sessaoNoMes({ data: "2026-12-05" }, null), true);
});
test("intervaloDaCompetencia: vira o ano em dezembro", () => {
  assert.deepEqual(intervaloDaCompetencia("2026-12"), { inicio: "2026-12-01", fim: "2027-01-01" });
  assert.deepEqual(intervaloDaCompetencia("2026-01"), { inicio: "2026-01-01", fim: "2026-02-01" });
});
test("rotuloCompetencia e resumoCompetencia", () => {
  assert.equal(rotuloCompetencia("2026-01"), "Janeiro/2026");
  const sessoes = ["sessão", "sessões"];
  assert.equal(resumoCompetencia({ mes: "2026-12", qtd: 5, total: 38, substantivo: sessoes }), "5 sessões em Dezembro/2026 (38 no total)");
  assert.equal(resumoCompetencia({ mes: "2026-12", qtd: 1, substantivo: ["cobrança", "cobranças"] }), "1 cobrança em Dezembro/2026");
  assert.equal(resumoCompetencia({ mes: "2026-12", qtd: 0, total: 3, substantivo: sessoes }), "0 sessões em Dezembro/2026 (3 no total)");
});
```

- [ ] **Step 2: Rodar e ver falhar** — `cd web && node --test lib/cobranca.test.mjs`. Esperado: FAIL (as exportações novas não existem).
- [ ] **Step 3: Implementar** as 5 funções e a constante em `web/lib/cobranca.js`, reaproveitando `mesFiltroValido`, `intervaloDoMes` e `MESES_ROTULO`. `mesEfetivo`: `param === "todos"` → `null`; `mesFiltroValido(param)` se vier string válida; senão `mesFiltroValido(cookie)`; senão `null`. `sessaoNoMes` compara `String(sessao.data ?? "").slice(0, 7)`.
- [ ] **Step 4: Rodar e ver passar** — mesmo comando; esperado: todos os testes do arquivo PASS (os antigos continuam passando).
- [ ] **Step 5: Commit** — `git add web/lib/cobranca.js web/lib/cobranca.test.mjs` e `feat(competencia): regras puras do mês lembrado`.

---

### Task 2: Cookie, barra e as telas de Cobranças e Nova cobrança

**Files:**
- Create: `web/lib/competencia.js`, `web/lib/actions/competencia.js`, `web/components/CompetenciaBar.js`
- Modify: `web/app/(app)/(gestao)/cobrancas/page.js`, `web/app/(app)/(gestao)/cobrancas/nova/page.js`

**Interfaces:**
- Consumes: de `lib/cobranca.js` (Task 1) `COOKIE_COMPETENCIA`, `mesEfetivo`, `rotuloCompetencia`, `resumoCompetencia`, `mesFiltroValido`.
- Produces:
  - `competenciaAtual(paramMes: unknown) -> Promise<string | null>` em `web/lib/competencia.js` (lê `cookies()` e chama `mesEfetivo`).
  - `definirCompetencia(mes: string | null) -> Promise<void>` em `web/lib/actions/competencia.js` (`"use server"`): `mesFiltroValido(mes)` válido → grava o cookie; senão apaga.
  - `<CompetenciaBar mes={string|null} permitirTodos={boolean = true} resumo={string?} />` — client component.

- [ ] **Step 1: Ler** `cookies.md` do Next 16 (ver Global Constraints) e confirmar a forma de gravar/apagar cookie dentro de Server Action.
- [ ] **Step 2: Criar `competenciaAtual` e `definirCompetencia`** conforme as Interfaces. Opções do cookie: as das Global Constraints.
- [ ] **Step 3: Criar `CompetenciaBar`.** Linha com rótulo "Competência", `<input type="month" aria-label="Competência">` (classes `field mt-0 w-auto`, `key` com o mês para recomeçar ao mudar), botão "Ver todos" (`link text-sm`, só se `mes` e `permitirTodos`) e `resumo` em texto `text-muted`. Ao escolher um mês válido (`mesFiltroValido`) ou clicar "Ver todos": `startTransition` chamando `definirCompetencia`, depois `router.replace` para a mesma rota **sem** o parâmetro `mes` (preservando os outros) e `router.refresh()`. Input desabilitado enquanto pende. Valor vazio (campo apagado) não faz nada.
- [ ] **Step 4: Cobranças** (`cobrancas/page.js`): remover o `<input type="month" name="mes">` do formulário de filtros; `const mesAtivo = await competenciaAtual(mes)`; usar `mesAtivo` no lugar de `mesValido` em `listarCobrancas({ periodo })`, em `filtrosDoRelatorio` e nos links de relatório/envio; renderizar `<CompetenciaBar>` acima do formulário, com `resumo` só quando há `mesAtivo` (`resumoCompetencia` sem `total`, substantivo `["cobrança","cobranças"]`). Lista vazia com `mesAtivo`: `Nenhuma cobrança em ${rotuloCompetencia(mesAtivo)}. Use "Ver todos" para ver as de outros meses.` (a mensagem de "filtrado" por situação/paciente continua como está).
- [ ] **Step 5: Nova cobrança** (`cobrancas/nova/page.js`): `const mes = mesDoParametro(await competenciaAtual(mesParam))` (nulo cai no mês anterior, como hoje); trocar o formulário "Mês de referência/Carregar" por `<CompetenciaBar mes={valorMes(mes)} permitirTodos={false} />`.
- [ ] **Step 6: Verificar** — em `web/`: `npm run lint` sem erros novos e `npm run build` termina sem erro.
- [ ] **Step 7: Commit** — `feat(competencia): barra de competência em Cobranças e Nova cobrança`.

---

### Task 3: Cadastro do paciente

**Files:**
- Modify: `web/app/(app)/(gestao)/pacientes/[id]/page.js`, `web/app/(app)/(gestao)/pacientes/[id]/receber/page.js`

**Interfaces:**
- Consumes: `competenciaAtual`, `CompetenciaBar` (Task 2); `sessaoNoMes`, `intervaloDaCompetencia`, `rotuloCompetencia`, `resumoCompetencia` (Task 1); `listarSessoesElegiveis(pacienteId, { inicio, fim })` e `listarCobrancas({ pacienteId, periodo })` já existentes.

- [ ] **Step 1: Aba Sessões** (`pacientes/[id]/page.js`): ler `mes` de `searchParams`; `mesAtivo = await competenciaAtual(mes)`; `sessoesDoMes = mesAtivo ? sessoes.filter((s) => sessaoNoMes(s, mesAtivo)) : sessoes`. Colocar `<CompetenciaBar>` no topo da aba (depois do bloco de crédito, que continua sem filtro), com `resumo` quando há `mesAtivo` (`total: sessoes.length`, substantivo `["sessão","sessões"]`). Listar `sessoesDoMes`. Vazio: se `sessoes.length === 0`, mantém "Nenhuma sessão registrada."; se há sessões mas nenhuma no mês, `Nenhuma sessão em ${rotuloCompetencia(mesAtivo)}. Use "Ver todos" para ver as de outros meses.`
- [ ] **Step 2: Aba Cobranças**: `<CompetenciaBar>` no topo da aba (sem `resumo`); `listarSessoesElegiveis(pacienteId, mesAtivo ? intervaloDaCompetencia(mesAtivo) : undefined)` e `listarCobrancas({ pacienteId, periodo: mesAtivo ?? undefined })`. Vazio de "Cobranças do paciente" com `mesAtivo`: `Nenhuma cobrança deste paciente em ${rotuloCompetencia(mesAtivo)}.`
- [ ] **Step 3: Receber Sessões** (`receber/page.js`): receber `searchParams`; filtrar o resultado de `listarSessoesReceptiveis` com `sessaoNoMes`; `<CompetenciaBar>` acima do formulário com `resumo` (`total` = lista sem filtro); `RecebimentoLoteForm` recebe a lista filtrada. Mês sem sessões a receber, havendo em outros meses: mesma mensagem do Step 1, adaptada a "a receber".
- [ ] **Step 4: Verificar** — `npm run lint` e `npm run build` em `web/` sem erro.
- [ ] **Step 5: Commit** — `feat(competencia): competência nas abas e no recebimento do paciente`.

---

### Task 4: Smoke no navegador e registro

**Files:**
- Create: `web/scripts/smoke-competencia-lembrada.mjs`
- Modify: `docs/backlog.md`

**Interfaces:**
- Consumes: o preview standalone no ar; o padrão de `web/scripts/smoke-cobranca-relatorio.mjs` (usuário descartável, `criar_cobranca` via RPC como o usuário, `limpar()`, `cenario()`, `ok()`).

- [ ] **Step 1: Escrever o smoke** copiando a estrutura do `smoke-cobranca-relatorio.mjs` (cabeçalho com a receita de execução, usuário e dados descartáveis, limpeza no `finally`). Dados: paciente "Alfa" com sessões 05/10, 12/10 (cobradas numa cobrança de out/2026), 03/11 (cobrada em nov/2026), 30/11 e 01/12 (sem cobrança); paciente "Beta" com uma cobrança em out/2026. Escolher o mês na barra com `page.fill('input[aria-label="Competência"]', "2026-10")`. Checagens (todas com `ok(...)`):
  1. Sem cookie, `/cobrancas` lista 3 cobranças e não mostra "Ver todos".
  2. Escolher 2026-10 → 2 cobranças, texto "2 cobranças em Outubro/2026", URL sem `mes`.
  3. `/pacientes/<Alfa>?aba=sessoes` → 2 sessões e "2 sessões em Outubro/2026 (5 no total)".
  4. `/pacientes/<Alfa>/receber` → só as 2 sessões de outubro.
  5. `/pacientes/<Alfa>?aba=cobrancas` → 1 cobrança; "Sessões sem cobrança" não traz 30/11 nem 01/12.
  6. `/cobrancas/nova` abre com o campo em `2026-10` e sem "Ver todos".
  7. Com cookie 2026-10, `/cobrancas?mes=2026-11` lista 1 cobrança; `/cobrancas` sem parâmetro volta a 2 (cookie intacto). Estando em `?mes=2026-11`, escolher 2026-10 na barra → 2 cobranças e URL sem `mes`.
  8. `/cobrancas?mes=lixo` usa o cookie (2 cobranças).
  9. Escolher 2026-09 em `?aba=sessoes` → mostra "Nenhuma sessão em Setembro/2026" e "Ver todos", e **não** "Nenhuma sessão registrada".
  10. "Ver todos" → `/cobrancas` volta a 3; `/cobrancas/nova` abre no mês anterior (`valorMes(mesAnterior())` de `lib/cobranca.js`).
  11. Nenhum `pageerror` no navegador.
- [ ] **Step 2: Subir o preview e rodar** (de `web/`, com nenhum servidor antigo no ar): `npm run build`; copiar `public` e `.next/static` para `.next/standalone`; subir `PORT=3100 HOSTNAME=localhost SUPABASE_SERVICE_ROLE_KEY=invalida node --env-file=.env.local .next/standalone/server.js`; em outro terminal `BASE=http://localhost:3100 node --env-file=.env.local scripts/smoke-competencia-lembrada.mjs`. Esperado: todas as checagens PASS e "Limpeza concluída." sem ERRO. Encerrar o preview depois.
- [ ] **Step 3: Corrigir** o que falhar no código das Tasks 2–3 (não no smoke, salvo erro do próprio smoke), repetindo o Step 2 até passar.
- [ ] **Step 4: Registrar** em `docs/backlog.md` uma linha com o próximo número livre: o que foi feito, a data, o spec/plano e "verificado com `scripts/smoke-competencia-lembrada.mjs` (N checagens)". Pendência registrada: competência vale por navegador (não por conta).
- [ ] **Step 5: Commit** — `test(competencia): smoke do mês lembrado` e, em separado, `docs(backlog): registrar a competência lembrada`.
