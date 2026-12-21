# Receita Saúde automático via Rebots Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cada profissional escolhe entre exportar o arquivo do Carnê-Leão (como hoje) ou emitir o recibo do Receita Saúde automaticamente pela API da Rebots, com tela de consumo mensal (R$ 0,31 por processamento) e envio do PDF ao pagador e ao profissional.

**Architecture:** Espelha o pipeline da NFS-e: tabela própria de recibos com status, gatilho `after()` depois do recebimento, varredura horária (n8n), callback assíncrono da Rebots, entrega por canal com reivindicação (claim). Regras puras em `web/lib/receita-saude/` testadas com `node --test`; acesso a banco por funções que recebem o client do Supabase (fake nos testes); telas em Server Components do App Router.

**Tech Stack:** Next.js 16 (App Router, `after()`), React 19, Supabase (Postgres + RLS), Node `--test` (`*.test.mjs`), Resend (e-mail), Evolution API (WhatsApp), n8n.

**Spec:** `docs/superpowers/specs/2026-12-21-receita-saude-rebots-design.md` (aprovado em 2026-12-21).

## Global Constraints

- Preço do profissional: **R$ 0,31 por processamento** (emissão ou cancelamento), sem franquia, sem "excedente". O pacote do dono com a Rebots não aparece em nenhuma tela.
- Código de ocupação do psicólogo: **255**. Registro no formato `CRP-UU/NNNNN`.
- Repositório PÚBLICO: nenhum CPF, CNPJ, e-mail, telefone, chave ou nome reais em teste, fixture, doc ou PR. Use CPFs fictícios com dígitos verificadores válidos (ex.: `11144477735`, `52998224725`), e-mails `@example.com`. Credenciais só em variáveis de ambiente: `REBOTS_API_URL`, `REBOTS_IDENTIFICADOR`, `REBOTS_MASTER_KEY`, `REBOTS_CALLBACK_TOKEN_SANDBOX`, `REBOTS_CALLBACK_TOKEN_PRODUCAO`, `RECEITA_SAUDE_CRON_SECRET`. **`web/.env.local` já tem as três primeiras apontando para o sandbox; a `REBOTS_MASTER_KEY` não pode ser regenerada: nunca sobrescrever, imprimir ou commitar.** A worktree não tem `.env.local`; para rodar smoke, exporte as variáveis a partir da pasta principal do repositório, sem copiá-las para arquivos versionados.
- Next.js desta versão tem mudanças incompatíveis: ler o guia correspondente em `web/node_modules/next/dist/docs/` antes de escrever rota, Server Action ou página (`web/AGENTS.md`).
- Código testado com `node --test` usa **imports relativos** (`./x.js`), nunca o alias `@/`. O alias só vale em rotas, ações, páginas e componentes. `web/lib/package.json` já declara `"type": "module"`.
- Rodar testes a partir de `web/`: `node --test lib/receita-saude/*.test.mjs`.
- "Hoje" e meses sempre em Brasília (`hojeISO()` de `web/lib/periodo-agenda.js`). Consultas sem recorte de período usam `lerEmPaginas` (`web/lib/ler-em-paginas.js`).
- RLS por dono (`owner = auth.uid() or public.is_admin()`). Toda escrita nas tabelas novas passa por código de servidor com `createAdminClient()` (`web/lib/supabase/admin.js`) depois de conferir a sessão e o dono; o usuário só lê.
- Um commit por preocupação, conventional commits (`feat(receita-saude): ...`), terminando com `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Nunca `git push`.
- Verificação de interface: `cd web && npm run lint && npm run build`; teste de tela com Playwright CLI contra `build` + servidor standalone (nunca `next dev`): copiar `public` e `.next/static` para `.next/standalone`, subir com `HOSTNAME=localhost PORT=3100`.
- Migration aplicada em produção por `node scripts/aplicar_migration.mjs <arquivo>` (usa `SUPABASE_DB_PASSWORD`) **antes** de publicar código que lê as colunas novas. Ensaio de migration contra produção roda num único bloco, com rollback.

## Review Focus

Entradas e condições que o desenho implica mas nenhuma tarefa de regra exercita sozinha; cada linha tem o teste na tarefa dona do código.

1. **Callback duplicado ou fora de ordem** (sucesso repetido, cancelamento antes da emissão, mesmo `receipt_id` de outro ambiente): nunca contar dois processamentos, nunca reenviar a entrega, sempre responder 200 quando não há o que fazer (Tarefa 9).
2. **Sandbox chegando ao paciente**: recibo de ambiente `sandbox` nunca dispara e-mail ou WhatsApp, nem cópia ao profissional, nem entra no consumo (Tarefas 3, 6 e 10).
3. **Virada de mês e fuso**: callback às 23h50 de Brasília do último dia do mês (já é o mês seguinte em UTC) conta no mês certo (Tarefa 3).
4. **Renovação de token em paralelo**: duas chamadas recebem 401 ao mesmo tempo; só uma renova, a outra relê; nunca dois tokens novos seguidos, porque o novo revoga o anterior (Tarefa 7).
5. **Pagador igual ao emissor, CPF inválido ou valor/ data fora das regras**: vira pendência com motivo, sem chamar a Rebots e sem gastar processamento (Tarefa 4).

---

### Task 1: Migration e ensaio

**Files:**
- Create: `supabase/migrations/20261221000001_receita_saude.sql`
- Create: `scripts/ensaiar_receita_saude.mjs`

**Interfaces:**
- Produces: tabelas `ReceitaSaudeEmissor`, `ReciboReceitaSaude`, `ReceitaSaudeProcessamento`, `ReceitaSaudeToken` e coluna `RecebimentoSessao.recibo_receita_saude`, com os nomes de colunas abaixo (as demais tarefas leem e escrevem exatamente estes).

Colunas (além das do spec, estas são decisões do plano, marcadas ★):

- `ReceitaSaudeEmissor`: `owner uuid primary key references auth.users(id)`, `modo text not null default 'exportacao' check in ('exportacao','rebots')`, `emissao_automatica bool not null default true`, `liberado bool not null default false`, `issuer_code text`, `issuer_versao int not null default 1` ★, `emissor_ambiente text check in ('sandbox','producao')` ★ (ambiente em que o emissor foi ativado; se diferir do ambiente atual da API, o emissor conta como inativo e pede nova ativação), `cpf_emissor text`, `registro_emissor text`, `occupation_code int not null default 255`, `aceite_em timestamptz`, `aceite_versao text`, `procuracao_declarada_em timestamptz`, `duas_etapas_conferida_em timestamptz`, `emissor_ativo_em timestamptz`, `ativado_em timestamptz`, `bloqueio_codigo text`, `bloqueio_mensagem text`, `bloqueio_em timestamptz`, `created_at`, `updated_at`.
- `ReciboReceitaSaude`: `id bigint generated always as identity primary key` (é o `receipt_id`), `owner`, `recebimento bigint references "Recebimento"(id) on delete set null` ★, `paciente bigint not null references "Paciente"(id)`, `cpf_pagador`, `cpf_beneficiario`, `pagador_nome`, `pagador_email`, `pagador_telefone` ★ (contato de quem paga, fotografado na criação), `valor numeric(12,2)`, `data_pagamento date`, `descricao text`, `ambiente` (`sandbox`|`producao`), `status` (`fila`,`processando`,`emitido`,`erro`,`cancelando`,`cancelado`), `chave`, `pdf_base64`, `erro_codigo`, `erro_mensagem`, `erro_reenviavel bool not null default false`, `ultimo_erro` (falha de cancelamento ou de entrega), `tentativas_envio int not null default 0`, `tentativas_cancelamento int not null default 0` ★, `emitido_em`, `cancelado_em`, `motivo_cancelamento`, `enviada_email_em`, `enviada_whatsapp_em`, `copia_profissional_em`, `tentativas_entrega int not null default 0`, `alertada_em`, `created_at`, `updated_at`.
- Índice único parcial `recibo_ocupa_lugar` em `(recebimento, paciente)` onde `status in ('fila','processando','emitido','cancelando') or (status='erro' and erro_reenviavel)`.
- `ReceitaSaudeProcessamento`: `id`, `owner`, `recibo bigint references "ReciboReceitaSaude"(id)`, `acao in ('issue','cancel')`, `tentativa int`, `sucesso bool`, `ambiente`, `ocorrido_em timestamptz default now()`, `unique (recibo, acao, tentativa)`.
- `ReceitaSaudeToken`: `ambiente text primary key`, `token text`, `obtido_em timestamptz`, `renovando_ate timestamptz`.
- `RecebimentoSessao.recibo_receita_saude bigint references "ReciboReceitaSaude"(id)`.
- RLS ligada nas quatro; política de `select` por dono/admin nas três com `owner`; **nenhuma** política de escrita para usuário; `ReceitaSaudeToken` sem política nenhuma. `revoke` de escrita de `anon`/`authenticated` onde o padrão do projeto fizer isso.
- Gatilhos (função `security definer`, `set search_path = public`, `revoke ... from public, anon, authenticated`, mensagem `RECIBO: cancele o recibo do Receita Saúde antes de ...`): `BEFORE DELETE` e `BEFORE UPDATE OF data_recebimento` em `"Recebimento"`; `BEFORE DELETE` e `BEFORE UPDATE OF valor_aplicado, recebimento` em `"RecebimentoSessao"` (necessário porque `excluirRecebimento` em `web/lib/actions/recebimentos.js` apaga as linhas antes do recebimento). Recusam quando existir recibo com status `processando`, `emitido` ou `cancelando` ligado à linha. O gatilho de `"Recebimento"` deve rodar sem conflitar com `Recebimento_cobranca_aa_nota_bloqueia_delete` (ver `20261112000003_nfse_bloqueio_recebimento.sql`: gatilhos BEFORE disparam em ordem alfabética do nome).

- [ ] **Step 1: Escrever `scripts/ensaiar_receita_saude.mjs`** (bloco único, transação com `rollback`, no padrão de `scripts/aplicar_migration.mjs`: conexão por `SUPABASE_DB_PASSWORD`, sem imprimir segredos). Ele aplica o SQL da migration dentro da transação, cria dados fictícios e verifica: (a) segundo recibo `fila` para o mesmo (`recebimento`, `paciente`) falha com `23505`; (b) depois de marcar o primeiro `erro` com `erro_reenviavel=false`, o segundo é aceito; com `erro_reenviavel=true` continua falhando; (c) `delete` de `RecebimentoSessao` e de `Recebimento` com recibo `emitido` levanta a mensagem `RECIBO:`; com recibo `cancelado` passa; (d) `update` de `data_recebimento` com recibo `emitido` falha; (e) `ReceitaSaudeProcessamento` repetido em (`recibo`,`acao`,`tentativa`) dá `23505`; (f) com `set local role authenticated` e `request.jwt.claims` de um dono, `select` só devolve as próprias linhas e `insert`/`update` em `ReceitaSaudeEmissor` falha por RLS; `ReceitaSaudeToken` nega até `select`. Termina com `rollback` e imprime `ENSAIO OK`.
- [ ] **Step 2: Rodar o ensaio e ver falhar** (a migration ainda não existe): `node scripts/ensaiar_receita_saude.mjs` → erro de arquivo/relação inexistente.
- [ ] **Step 3: Escrever a migration** com as tabelas, índices, RLS e gatilhos acima. Idempotente onde o padrão do repo é (`if not exists`, `drop trigger if exists`).
- [ ] **Step 4: Rodar o ensaio** → `ENSAIO OK`. Rodar `node scripts/aplicar_migration.mjs` **não** faz parte desta tarefa (é da Tarefa 18, na hora do deploy).
- [ ] **Step 5: Commit** — `git add supabase/migrations/20261221000001_receita_saude.sql scripts/ensaiar_receita_saude.mjs && git commit -m "feat(receita-saude): tabelas, RLS e gatilhos da emissão automática"`.

---

### Task 2: Constantes e mapa de erros

**Files:**
- Create: `web/lib/receita-saude/constantes.js`, `web/lib/receita-saude/erros.js`
- Test: `web/lib/receita-saude/erros.test.mjs`

**Interfaces:**
- Produces (`constantes.js`): `PRECO_PROCESSAMENTO_CENTAVOS = 31`, `OCUPACAO_PSICOLOGO = 255`, `VALOR_MAXIMO = 99999999.99`, `LIMITE_DESCRICAO = 255`, `LIMITE_TENTATIVAS_ENTREGA = 3`, `HORAS_PROCESSANDO_PARA_ALERTA = 26`, `PRAZO_CANCELAMENTO_DIAS = 10`, `TERMO_VERSAO = "2026-12-21"`, `STATUS_QUE_OCUPAM = ["fila","processando","emitido","cancelando"]`.
- Produces (`erros.js`): `interpretarStatusMessage(statusMessage: string): { codigo: string|null, mensagem: string, quem: "profissional"|"psiagente"|"rebots", escopo: "emissor"|"plataforma"|"recibo", reenviavel: boolean }`.

Tabela de decisão (códigos do `ISSUE_ERROR_NN`, doc v2.1 da Rebots): reenviáveis com o mesmo `receipt_id` = 31, 32, 35, 39, 40, 42, 43, 44, 45, 54, 55, 56. `escopo "emissor"` (impede qualquer emissão do profissional; grava `bloqueio_*`) = 31, 39, 40, 42, 43, 44, 45, 46. `escopo "plataforma"` (trava todos; `quem "psiagente"`) = 30, 32, 35. Demais = `escopo "recibo"`. `quem "profissional"` para 31, 39, 40, 42, 43, 44, 45, 46, 50, 51, 52, 60; `quem "rebots"` para 53, 54, 55, 56 e desconhecidos. A mensagem em português de cada código vem da página de erros (https://rebots.com.br/documentacao-api/erros), reescrita para o profissional com a ação corretiva (ex.: 39 → "Desative a verificação em duas etapas da sua conta gov.br e tente de novo"; 31 → "Conceda (ou renove) a procuração no e-CAC para a PsiAgente"; 60 → "O prazo de 10 dias para cancelar este recibo passou").

- [ ] **Step 1: Escrever o teste.**
```js
import test from "node:test";
import assert from "node:assert/strict";
import { interpretarStatusMessage } from "./erros.js";

test("31: procuração, reenviável, trava o emissor", () => {
  const r = interpretarStatusMessage("ISSUE_ERROR_31: Procuração não concedida ou expirada. Verifique o status da procuração deste emitente.");
  assert.deepEqual([r.codigo, r.quem, r.escopo, r.reenviavel], ["31", "profissional", "emissor", true]);
});
test("32: caixa postal da PsiAgente trava a plataforma", () => {
  const r = interpretarStatusMessage("ISSUE_ERROR_32: O procurador possui mensagens de leitura obrigatórias pendentes na Receita Federal");
  assert.deepEqual([r.quem, r.escopo, r.reenviavel], ["psiagente", "plataforma", true]);
});
test("50: CPF do pagador é definitivo e só do recibo", () => {
  const r = interpretarStatusMessage("ISSUE_ERROR_50: O pagador é inválido ou seu CPF não existe na base de dados da Receita Federal");
  assert.deepEqual([r.escopo, r.reenviavel, r.quem], ["recibo", false, "profissional"]);
});
test("60: prazo de cancelamento é definitivo", () => {
  assert.equal(interpretarStatusMessage("ISSUE_ERROR_60: O prazo para cancelar").reenviavel, false);
});
test("texto desconhecido não quebra e vai para a Rebots", () => {
  const r = interpretarStatusMessage("algo novo");
  assert.deepEqual([r.codigo, r.quem, r.reenviavel], [null, "rebots", false]);
  assert.match(r.mensagem, /algo novo/);
});
test("os 12 códigos reenviáveis são exatamente os da documentação", () => {
  const reenv = [30,31,32,35,39,40,42,43,44,45,46,50,51,52,53,54,55,56,60]
    .filter((n) => interpretarStatusMessage(`ISSUE_ERROR_${n}: x`).reenviavel);
  assert.deepEqual(reenv, [31,32,35,39,40,42,43,44,45,54,55,56]);
});
```
- [ ] **Step 2: Rodar e ver falhar:** `cd web && node --test lib/receita-saude/erros.test.mjs` → FAIL (módulo inexistente).
- [ ] **Step 3: Implementar** `constantes.js` e `erros.js` pela tabela de decisão acima (extrair o número com `/ISSUE_ERROR_(\d+)/`).
- [ ] **Step 4: Rodar** → PASS.
- [ ] **Step 5: Commit** — `feat(receita-saude): constantes e mapa de erros da Rebots`.

---

### Task 3: Datas de Brasília e consumo mensal

**Files:**
- Create: `web/lib/receita-saude/consumo.js`
- Test: `web/lib/receita-saude/consumo.test.mjs`

**Interfaces:**
- Produces: `dataBrasilia(iso: string): string` (`"YYYY-MM-DD"`), `mesBrasilia(iso: string): string` (`"YYYY-MM"`), `resumirConsumo(lancamentos: {acao:"issue"|"cancel", sucesso:boolean, ambiente:string, ocorrido_em:string}[], mes: string): { emissoes:number, cancelamentos:number, falhas:number, processamentos:number, valorCentavos:number }`.
- Regra: só `ambiente === "producao"`; `processamentos = emissoes + cancelamentos + falhas` (callback de erro conta como processamento até a Rebots dizer o contrário, desenho "Escolhas"); `valorCentavos = processamentos * PRECO_PROCESSAMENTO_CENTAVOS` (importado de `./constantes.js`).

- [ ] **Step 1: Escrever os testes.**
```js
import test from "node:test";
import assert from "node:assert/strict";
import { dataBrasilia, mesBrasilia, resumirConsumo } from "./consumo.js";

test("23h50 de 31/01 em Brasília ainda é janeiro, apesar de já ser fevereiro em UTC", () => {
  assert.equal(mesBrasilia("2027-02-01T02:50:00Z"), "2027-01");
  assert.equal(dataBrasilia("2027-02-01T02:50:00Z"), "2027-01-31");
});
test("00h10 de 01/02 em Brasília já é fevereiro", () => {
  assert.equal(mesBrasilia("2027-02-01T03:10:00Z"), "2027-02");
});
test("conta emissões, cancelamentos e falhas só do mês e só de produção, a R$ 0,31", () => {
  const l = [
    { acao: "issue", sucesso: true, ambiente: "producao", ocorrido_em: "2027-01-10T15:00:00Z" },
    { acao: "issue", sucesso: true, ambiente: "producao", ocorrido_em: "2027-01-11T15:00:00Z" },
    { acao: "cancel", sucesso: true, ambiente: "producao", ocorrido_em: "2027-01-12T15:00:00Z" },
    { acao: "issue", sucesso: false, ambiente: "producao", ocorrido_em: "2027-01-13T15:00:00Z" },
    { acao: "issue", sucesso: true, ambiente: "sandbox", ocorrido_em: "2027-01-14T15:00:00Z" },
    { acao: "issue", sucesso: true, ambiente: "producao", ocorrido_em: "2027-02-02T15:00:00Z" },
  ];
  assert.deepEqual(resumirConsumo(l, "2027-01"), { emissoes: 2, cancelamentos: 1, falhas: 1, processamentos: 4, valorCentavos: 124 });
});
```
- [ ] **Step 2: Rodar** `node --test lib/receita-saude/consumo.test.mjs` → FAIL.
- [ ] **Step 3: Implementar** com `Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" })` (ou o utilitário que `web/lib/periodo-agenda.js` já usa para `hojeISO()`; reaproveitar se exportar algo equivalente).
- [ ] **Step 4: Rodar** → PASS.
- [ ] **Step 5: Commit** — `feat(receita-saude): consumo mensal em horário de Brasília`.

---

### Task 4: Validação local, CRP e descrição

**Files:**
- Create: `web/lib/receita-saude/validacao.js`
- Test: `web/lib/receita-saude/validacao.test.mjs`

**Interfaces:**
- Consumes: `cpfValido(cpf: string): boolean` de `../carne-leao-txt.js`; `VALOR_MAXIMO`, `LIMITE_DESCRICAO`.
- Produces:
  - `normalizarRegistroCrp(texto: string): string|null` → `"CRP-UU/NNNNN"` ou `null`.
  - `montarDescricao(datasAtendimento: string[] /* YYYY-MM-DD */): string`.
  - `validarRecibo(r: { cpfPagador, cpfBeneficiario, valor, dataPagamento /* YYYY-MM-DD */, descricao }, ctx: { cpfEmissor: string, hoje: string }): { ok: true } | { ok: false, motivo: string }`.

Regras: CPFs válidos (dígitos verificadores); `cpfPagador !== cpfEmissor` (`motivo` menciona que o profissional não pode ser o pagador); `0 < valor <= VALOR_MAXIMO`; `dataPagamento <= hoje`; prazo: `hoje <= último dia de fevereiro do ano seguinte ao da data` (ano bissexto conta); `descricao.length <= 255`. `montarDescricao`: 1 data → `"Atendimento psicologico"`; várias → `"Atendimentos psicologicos realizados em: 05/01/2027, 12/01/2027"` (ordenadas, sem repetição); se passar de 255, cai para `"Atendimentos psicologicos realizados de 05/01/2027 a 28/01/2027 (N sessoes)"` (decisão do plano, para não bloquear quem paga o mês inteiro).

- [ ] **Step 1: Escrever os testes** com estes casos (valores exatos):
  - `normalizarRegistroCrp("crp 06/12345")` e `"06/12345"` e `"CRP-06/12345"` → `"CRP-06/12345"`; `"123"` → `null`; `"CRP 6/12345"` → `"CRP-06/12345"`.
  - `montarDescricao(["2027-01-05"])` → `"Atendimento psicologico"`; `montarDescricao(["2027-01-12","2027-01-05","2027-01-05"])` → `"Atendimentos psicologicos realizados em: 05/01/2027, 12/01/2027"`; 40 datas distintas → começa com `"Atendimentos psicologicos realizados de "`, termina com `"(40 sessoes)"` e tem ≤ 255 caracteres.
  - `validarRecibo` base `{cpfPagador:"52998224725", cpfBeneficiario:"52998224725", valor:150, dataPagamento:"2027-01-05", descricao:"x"}` com `ctx {cpfEmissor:"11144477735", hoje:"2027-01-20"}` → `{ok:true}`. Falham (`ok:false`): pagador = emissor; CPF `"12345678900"`; valor `0`; valor `100000000`; data `"2027-01-21"`; `dataPagamento:"2026-12-30"` com `hoje:"2027-03-01"` (prazo vencido) mas `ok:true` com `hoje:"2027-02-28"`; `dataPagamento:"2027-12-30"` com `hoje:"2028-02-29"` → `ok:true` (2028 bissexto) e `hoje:"2028-03-01"` → `ok:false`.
- [ ] **Step 2: Rodar** `node --test lib/receita-saude/validacao.test.mjs` → FAIL.
- [ ] **Step 3: Implementar** as três funções (aritmética de datas em string/`Date.UTC`, sem fuso local).
- [ ] **Step 4: Rodar** → PASS.
- [ ] **Step 5: Commit** — `feat(receita-saude): validação local, CRP e descrição do recibo`.

---

### Task 5: Linhas elegíveis e agrupamento

**Files:**
- Modify: `web/lib/data/carne-leao.js` (exportar `resolverRecebimentoSessao`; ampliar `SELECT_RECEBIMENTO_SESSAO` com `recebimento`, `recibo_receita_saude` e os contatos; novos campos na saída; nova função `listarLinhasParaRecibo`)
- Create: `web/lib/receita-saude/agrupamento.js`
- Test: `web/lib/receita-saude/agrupamento.test.mjs`

**Interfaces:**
- Produz em `carne-leao.js`: `resolverRecebimentoSessao(rs)` passa a devolver também `recebimentoId`, `pacienteId`, `reciboId` (`rs.recibo_receita_saude ?? null`), `pagadorEmail`, `pagadorTelefone` (contato do responsável; na falta, o da ficha do paciente vinculado; se o pagador é o próprio paciente, o dele — mesma ordem de `destinatarioDaCobranca`/`telefoneDeQuemPaga` em `web/lib/cobranca-envio.js`). Os campos antigos não mudam (os consumidores atuais não quebram).
- Produz: `listarLinhasParaRecibo({ ownerId, supabase, dataInicio, dataFim }): Promise<Linha[]>` — mesma consulta de `listarPagamentosElegiveis` (cliente service-role com `ownerId` obrigatório), já filtrada por `usaReceitaSaude` (documento "recibo"), paginada com `lerEmPaginas`, **sem** descartar linhas sem CPF.
- Produz (`agrupamento.js`): `agruparEmRecibos(linhas: Linha[], opcoes: { desdeData: string }): { grupos: Grupo[] }` onde `Grupo = { recebimentoId, pacienteId, linhaIds: number[], valor: number, dataPagamento: string, datasAtendimento: string[], cpfPagador, cpfBeneficiario, pagadorNome, pagadorEmail, pagadorTelefone }`.
- Regras: `Linha` é a saída de `resolverRecebimentoSessao` (`pagamentoId`, `valor`, `dataPagamento`, `dataAtendimento`, `pacienteNome`, `pagadorNome`, `cpfPagador`, `cpfBeneficiario`, `jaGerado` + os campos novos); `linhaIds` = `pagamentoId` de cada linha do grupo; um grupo por (`recebimentoId`, `pacienteId`); `valor` = soma de `valor` das linhas em centavos inteiros (`paraCentavos` de `../cobranca.js`) dividida por 100; **ignora** linhas com `reciboId` (qualquer status: recibo cancelado ou com erro definitivo nunca volta sozinho, só por "Emitir de novo"), com `jaGerado` (já entrou no arquivo do Carnê-Leão) e com `dataPagamento < desdeData`.

- [ ] **Step 1: Escrever os testes** de `agruparEmRecibos` com linhas fictícias: (a) duas linhas do mesmo recebimento e paciente (valores `100.10` e `49.90`) → um grupo de `150`; (b) duas linhas do mesmo recebimento e pacientes diferentes → dois grupos; (c) linha com `reciboId: 7` → fora; (d) linha com `jaGerado: "2027-01-02T00:00:00Z"` → fora; (e) `dataPagamento: "2027-01-04"` com `desdeData: "2027-01-05"` → fora e `"2027-01-05"` → dentro; (f) `datasAtendimento` do grupo traz as datas das sessões.
- [ ] **Step 2: Rodar** `node --test lib/receita-saude/agrupamento.test.mjs` → FAIL.
- [ ] **Step 3: Implementar `agrupamento.js`.**
- [ ] **Step 4: Rodar** → PASS.
- [ ] **Step 5: Ajustar `carne-leao.js`:** exportar o resolvedor, ampliar o select (PostgREST: `ResponsavelFinanceiro:responsavel_financeiro(... email, telefone, Paciente:paciente_vinculado(cpf, email, telefone))` e `Paciente!inner(id, nome, apelido, cpf, documento, email, telefone)`), acrescentar `listarLinhasParaRecibo`. Conferir que `/carne-leao` e a geração do TXT continuam iguais: `cd web && npm run build` sem erro e `node --test lib/*.test.mjs` sem regressão.
- [ ] **Step 6: Commit** — `feat(receita-saude): agrupamento de pagamentos em recibos` (um commit com as duas partes; a mudança em `carne-leao.js` só acrescenta campos).

---

### Task 6: Regras de entrega (texto e canais)

**Files:**
- Create: `web/lib/receita-saude/entrega-regras.js`
- Test: `web/lib/receita-saude/entrega-regras.test.mjs`

**Interfaces:**
- Consumes: `canaisDeEntrega`, `escaparHtml`, `normalizarTelefoneWhatsapp` de `../nota-fiscal.js`; `emailValido` de `../cobranca-envio.js`.
- Produces:
  - `canaisDoRecibo({ ambiente, pagadorEmail, pagadorTelefone, optInWhatsapp, jaEnviadoEmail, jaEnviadoWhatsapp, jaCopiouProfissional, emailProfissional }): { email:boolean, whatsapp:boolean, copiaProfissional:boolean }` — para `ambiente !== "producao"` tudo `false`; e-mail só se `emailValido`; cópia ao profissional só com `emailProfissional` válido e `!jaCopiouProfissional`, **independente** de o pagador ter e-mail.
  - `montarEmailRecibo({ pagadorNome, nomeProfissional }): { subject: string, html: string }`, `montarEmailCopiaProfissional({ pagadorNome, valor, dataPagamento, nomeProfissional }): { subject, html }` (valores e nomes passam por `escaparHtml`), `montarMensagemWhatsappRecibo({ nomeProfissional }): string`.

- [ ] **Step 1: Escrever os testes:** `canaisDoRecibo` com `ambiente:"sandbox"` → `{email:false, whatsapp:false, copiaProfissional:false}` mesmo com todos os dados; produção com e-mail `a@example.com`, telefone `(11) 99999-0000`, opt-in `true` → e-mail e WhatsApp `true`; opt-in `false` → WhatsApp `false`; sem e-mail do pagador mas com `emailProfissional: "p@example.com"` → `copiaProfissional:true`; `jaEnviadoEmail:true` → `email:false`; `montarEmailCopiaProfissional({pagadorNome:"<b>X</b>", ...}).html` não contém `<b>X</b>` cru (escapado); `montarMensagemWhatsappRecibo({nomeProfissional:"Ana"})` contém `"Ana"`.
- [ ] **Step 2: Rodar** `node --test lib/receita-saude/entrega-regras.test.mjs` → FAIL.
- [ ] **Step 3: Implementar.** Textos curtos e neutros em português (sem prometer validade fiscal além do que o PDF diz).
- [ ] **Step 4: Rodar** → PASS.
- [ ] **Step 5: Commit** — `feat(receita-saude): regras e textos de entrega do recibo`.

---

### Task 7: Cliente da Rebots, armazém de token e fake de teste

**Files:**
- Create: `web/lib/receita-saude/rebots-client.js`, `web/lib/receita-saude/token-store.js`, `web/lib/receita-saude/ambiente.js`, `web/lib/receita-saude/_fake-supabase.mjs`
- Test: `web/lib/receita-saude/rebots-client.test.mjs`, `web/lib/receita-saude/token-store.test.mjs`

**Interfaces:**
- `ambiente.js`: `ambienteDaApi(baseUrl: string): "sandbox"|"producao"` (`sandbox` se o host contém `sandbox.`), `criarClienteDoAmbiente({ env = process.env, supabase }): ClienteRebots` (lê `REBOTS_API_URL`, `REBOTS_IDENTIFICADOR`, `REBOTS_MASTER_KEY`; usa `criarArmazemDeToken(supabase, ambiente)`).
- `rebots-client.js`: `criarClienteRebots({ baseUrl, identificador, masterKey, armazem, fetchImpl = fetch, esperar = (ms) => new Promise(r => setTimeout(r, ms)) }): ClienteRebots`. Métodos, todos devolvendo `{ ok: true, dados } | { ok: false, tipo: "validacao"|"conflito"|"inexistente"|"proibido"|"auth"|"temporario", status: number, codigo: string|null, mensagem: string }` (nunca lançam):
  - `ativarEmissor({ issuerCode, cpf, occupationCode, registration })` → `POST /issuers` com `action:"enable"`.
  - `desativarEmissor({ issuerCode })` → `POST /issuers` com `action:"disable"`.
  - `emitir({ issuerCode, receiptId, payer, beneficiary, amount, date /* YYYY-MM-DD */, description })` → `POST /receipts` `action:"issue"`, `date` enviado como `"YYYY-MM-DDT00:00:00"`, `payer`/`beneficiary` só dígitos, `amount` número, **sem** campo `test`.
  - `cancelar({ issuerCode, receiptId, reason })` → `POST /receipts` `action:"cancel"`.
  - `registrarCallback({ url, token })` → `POST /endpoint`.
  - `enviarCertificado({ pfx: Buffer, senha })` → `POST /client/certificate` multipart (`identificador`, `certificate`, `password`).
  - Todo corpo leva `identificador`. Rotas sob `baseUrl` (que já termina em `/receita-saude/v2`). Erros: o corpo traz `error_code` e `error_message`. Mapeamento: 400/422 → `validacao`/`inexistente` (422), 403 → `proibido`, 409 → `conflito`, 401 → `auth`, 5xx/exceção de rede/timeout de 20 s → `temporario`.
  - Token: usa `armazem.ler()`; se não houver, renova. Em 401 (`AUTH_ERROR_004`/`005` ou qualquer 401), renova **uma vez** e repete a chamada uma vez.
- `token-store.js`: `criarArmazemDeToken(supabase, ambiente): { ler(): Promise<string|null>, tentarReservarRenovacao(segundos: number): Promise<boolean>, gravar(token: string): Promise<void>, aguardarOutraRenovacao(tokenAntigo: string|null, esperar): Promise<string|null> }`. A reserva é um `update ... set renovando_ate = agora + N s where ambiente = X and (renovando_ate is null or renovando_ate < agora)` que devolve a linha só para quem ganhou. Se a linha do ambiente não existir, o armazém a cria (insert que ignora conflito) antes de reservar. Quem perde a reserva espera (poll curto, até 10 s) até o token mudar e o relê; se não mudar, devolve `null` e a chamada vira `auth`.
- `_fake-supabase.mjs` (helper de teste, não é teste): `criarFakeSupabase(tabelas: Record<string, object[]>)` com `from(tabela).select/insert/update/delete/eq/is/in/not/lt/gte/lte/or/order/limit/maybeSingle/single` encadeável e `update(...).select()` devolvendo as linhas afetadas, no estilo do fake de `web/lib/nfse-entrega.test.mjs`; `insert` respeita uma lista opcional de chaves únicas para simular `23505`.

- [ ] **Step 1: Escrever `rebots-client.test.mjs`** com `fetchImpl` falso e armazém em memória:
  - emitir manda `Authorization: Bearer <token>`, corpo com `action:"issue"`, `receipt_id:42` (número), `date:"2027-01-05T00:00:00"`, `payer:"52998224725"` e sem a chave `test`.
  - 401 na primeira resposta → uma chamada a `/auth/token` com `{identificador, master_key}` → repete → `{ok:true}`; o armazém guarda o token novo.
  - **Review Focus 4:** duas chamadas simultâneas, ambas recebendo 401 com o token antigo, geram **uma só** chamada a `/auth/token` (a outra espera e relê); asserção: `contagemAuthToken === 1`.
  - 409 com `error_code:"RECEIPT_ERROR_023"` → `{ok:false, tipo:"conflito", codigo:"RECEIPT_ERROR_023"}`; 400 → `validacao`; 422 → `inexistente`; 403 → `proibido`; 500 e `fetchImpl` que lança → `temporario`; nenhum método lança.
  - 401 de novo depois de renovar → `{ok:false, tipo:"auth"}` sem laço.
- [ ] **Step 2: Escrever `token-store.test.mjs`:** dois `tentarReservarRenovacao(30)` seguidos no mesmo ambiente → `[true, false]`; depois de `renovando_ate` no passado → `true`; `gravar` limpa `renovando_ate`; ambientes diferentes não se afetam.
- [ ] **Step 3: Rodar** `node --test lib/receita-saude/rebots-client.test.mjs lib/receita-saude/token-store.test.mjs` → FAIL.
- [ ] **Step 4: Implementar** `_fake-supabase.mjs`, `token-store.js`, `rebots-client.js`, `ambiente.js`.
- [ ] **Step 5: Rodar** → PASS.
- [ ] **Step 6: Commit** — `feat(receita-saude): cliente da Rebots com token único e renovação reservada`.

---

### Task 8: Criação, envio e cancelamento de recibos

**Files:**
- Create: `web/lib/receita-saude/emissao.js`
- Test: `web/lib/receita-saude/emissao.test.mjs`

**Interfaces:**
- Consumes: `agruparEmRecibos` (T5), `validarRecibo`/`montarDescricao` (T4), `interpretarStatusMessage` (T2), cliente (T7).
- Produces:
  - `criarRecibosElegiveis(supabase, owner: string, deps: { hoje: string, ambiente: string, listarLinhas: (periodo: { dataInicio: string, dataFim: string }) => Promise<Linha[]> /* já presa ao dono: em produção é listarLinhasParaRecibo com ownerId e client service-role */, emissor: EmissorRow }): Promise<{ criados: number[], pendencias: { recebimentoId, pacienteId, motivo }[] }>` — chama `listarLinhas({ dataInicio: dataBrasilia(emissor.ativado_em), dataFim: hoje })`, agrupa as linhas desde `emissor.ativado_em` (data em Brasília), valida cada grupo com `validarRecibo` (`cpfEmissor = emissor.cpf_emissor`), insere `ReciboReceitaSaude` em `fila` (com `ambiente`, snapshot do pagador e `descricao`), grava `RecebimentoSessao.recibo_receita_saude` nas linhas do grupo e, em violação do índice único (`23505`), ignora o grupo. Grupo inválido **não** insere nada e entra em `pendencias`.
  - `enviarRecibo(supabase, cliente, reciboId: number): Promise<"enviado"|"pulado"|"erro"|"adiado">`: lê o recibo e o emissor; só segue se `status === "fila"`, emissor com `modo === "rebots"`, `emissor_ativo_em` preenchido, `emissor_ambiente === recibo.ambiente`, sem `bloqueio_codigo`; **reivindica antes de chamar a Rebots**: `update` condicional `status:"processando", tentativas_envio: n+1` com `.eq("status","fila").eq("tentativas_envio", n)`; quem não ganhar retorna `"pulado"`. Resposta da Rebots: `ok` → fica `processando` (o resultado vem pelo callback); `temporario` → volta para `fila` e `"adiado"`; `conflito` com `RECEIPT_ERROR_023` → fica `processando`; `validacao`/`inexistente`/`proibido` → `status:"erro"`, `erro_codigo`, `erro_mensagem`, `erro_reenviavel:false`; `auth` → volta para `fila` e `"adiado"` (problema de plataforma, a varredura repete).
  - `cancelarRecibo(supabase, cliente, reciboId: number, motivo: string): Promise<{ ok: boolean, mensagem?: string }>`: só de `emitido` para `cancelando` (claim condicional; incrementa `tentativas_cancelamento`), chama `cancelar`; `temporario`/`auth` → volta para `emitido` com `ultimo_erro` e `ok:false`; `validacao`/`conflito` → volta para `emitido` com `ultimo_erro`.
  - `reenviarCorrigido(supabase, reciboId: number): Promise<boolean>` — de `erro` com `erro_reenviavel` para `fila` (mesmo `receipt_id`), zerando `erro_*`.
  - `emitirDeNovo(supabase, reciboId: number): Promise<number|null>` — para recibo `erro` não reenviável ou `cancelado`: cria **outro** recibo (id novo) para as mesmas linhas, reapontando `recibo_receita_saude`; devolve o novo id ou `null` se o antigo não estiver nesses estados.

- [ ] **Step 1: Escrever os testes** (fake de T7 e cliente falso):
  - `criarRecibosElegiveis` com 2 grupos válidos → 2 recibos `fila`, `ambiente` do contexto, linhas apontando para o recibo; chamar de novo → `criados: []` (as linhas já têm `reciboId`).
  - **Review Focus 5:** grupo com pagador = emissor → sem inserção, `pendencias[0].motivo` preenchido, cliente nunca chamado.
  - violação `23505` no insert → ignorada sem lançar.
  - `enviarRecibo` ok → `processando`, `tentativas_envio: 1`, `emitir` chamado 1 vez; chamado duas vezes em paralelo → `emitir` chamado 1 vez (claim); `temporario` → `fila` e `"adiado"`; `validacao` → `erro` e `erro_reenviavel:false`; modo `exportacao` → `"pulado"` e `emitir` não chamado; `bloqueio_codigo:"31"` → `"pulado"`; `emissor_ambiente` diferente do `ambiente` do recibo → `"pulado"`.
  - `cancelarRecibo` de `emitido` → `cancelando`; de `fila` → `ok:false`; `temporario` → volta a `emitido` com `ultimo_erro`.
  - `reenviarCorrigido` só com `erro_reenviavel`; `emitirDeNovo` de `cancelado` cria recibo com `id` diferente e linhas reapontadas; de `emitido` → `null`.
- [ ] **Step 2: Rodar** `node --test lib/receita-saude/emissao.test.mjs` → FAIL.
- [ ] **Step 3: Implementar** `emissao.js`.
- [ ] **Step 4: Rodar** → PASS.
- [ ] **Step 5: Commit** — `feat(receita-saude): criar, enviar e cancelar recibos pela Rebots`.

---

### Task 9: Callback da Rebots

**Files:**
- Create: `web/lib/receita-saude/callback.js`, `web/app/api/receita-saude/callback/route.js`
- Test: `web/lib/receita-saude/callback.test.mjs`

**Interfaces:**
- Consumes: `interpretarStatusMessage` (T2), fake (T7).
- Produces (`callback.js`):
  - `identificarAmbienteDoToken(headerAuthorization: string|null, env): "sandbox"|"producao"|null` — aceita o token puro ou `Bearer <token>`, compara em tempo constante (`crypto.timingSafeEqual` sobre digests SHA-256) com `REBOTS_CALLBACK_TOKEN_SANDBOX` e `REBOTS_CALLBACK_TOKEN_PRODUCAO`; segredo ausente nunca casa.
  - `tratarCallback(supabase, payload, { ambiente, baixarPdf: (url: string) => Promise<string /* base64 */>, agora?: Date }): Promise<{ status: 200|500, resultado: "aplicado"|"duplicado"|"ignorado"|"falhou", reciboId?: number, acao?: "issue"|"cancel", sucesso?: boolean }>`.
- Regras: lê `payload.data` (`receipt_id` string, `issuer_code`, `success`, `key`, `file_url`, `status_message`, `original_action`, `test`). Recibo desconhecido, `issuer_code` que não confere ou `recibo.ambiente !== ambiente` → `200 "ignorado"` (log; devolver 5xx faria a Rebots reenviar por 48 h sem chance de sucesso). **Issue com sucesso** (recibo em `processando`): baixa o PDF **antes** de gravar; se a baixada falhar → `500 "falhou"` sem gravar nada; grava num único `update` condicional em `status='processando'`: `status:"emitido"`, `chave`, `pdf_base64`, `emitido_em`, limpa `erro_*`; em produção marca `RecebimentoSessao.carne_leao_gerado_em` (onde ainda nulo) para as linhas do recibo; grava `ReceitaSaudeProcessamento` (`acao:"issue"`, `tentativa: recibo.tentativas_envio`, `sucesso:true`). **Issue com erro:** `status:"erro"`, `erro_codigo`, `erro_mensagem`, `erro_reenviavel` (de T2); lançamento com `sucesso:false`; se `escopo === "emissor"` grava `bloqueio_codigo/mensagem/em` no emissor. **Cancel com sucesso** (recibo em `cancelando`): `status:"cancelado"`, `cancelado_em`, lançamento `acao:"cancel"`, `tentativa: tentativas_cancelamento`. **Cancel com erro:** volta a `emitido` com `ultimo_erro` e lançamento `sucesso:false`. Repetição (recibo já no estado final da ação, ou lançamento já existente por `23505`) → `200 "duplicado"` sem nova gravação. A entrega depois do 200 é ligada na Tarefa 10 (passo 5), usando `reciboId`/`acao`/`sucesso` do retorno.
- Rota: `POST`; `identificarAmbienteDoToken` → `401` se `null`; `request.json()`; `baixarPdf` = `fetch` com `AbortSignal.timeout(15000)` convertendo para base64; responde `Response.json({ ok }, { status })`. Usa `createAdminClient()`.

- [ ] **Step 1: Escrever os testes** com fixtures de payload (sem dado real; use os formatos da documentação): sucesso de emissão aplica e marca `carne_leao_gerado_em` só em `producao`; **Review Focus 1:** o mesmo payload duas vezes → segunda é `"duplicado"` e há **um** lançamento de consumo; cancelamento chegando para recibo ainda `processando` (fora de ordem) → `"ignorado"`/sem corromper; `receipt_id` inexistente → `200 "ignorado"`; ambiente do token ≠ ambiente do recibo → `200 "ignorado"`; `baixarPdf` que lança → `500` e o recibo continua `processando` sem lançamento; erro `ISSUE_ERROR_31` → recibo `erro` reenviável + `bloqueio_codigo:"31"` no emissor; erro `ISSUE_ERROR_50` → `erro` definitivo sem bloqueio; falha de cancelamento (`ISSUE_ERROR_60`) → volta a `emitido` com `ultimo_erro`; `identificarAmbienteDoToken`: token certo (puro e com `Bearer`) → ambiente, token errado ou ausente → `null`, env sem o segredo → `null`.
- [ ] **Step 2: Rodar** `node --test lib/receita-saude/callback.test.mjs` → FAIL.
- [ ] **Step 3: Implementar** `callback.js` e a rota (ler o guia de Route Handlers em `web/node_modules/next/dist/docs/` antes).
- [ ] **Step 4: Rodar** → PASS; `cd web && npm run lint`.
- [ ] **Step 5: Commit** — `feat(receita-saude): callback da Rebots com baixa do PDF e consumo`.

---

### Task 10: Entrega do recibo (e-mail, WhatsApp e cópia)

**Files:**
- Create: `web/lib/receita-saude/entrega.js`
- Test: `web/lib/receita-saude/entrega.test.mjs`

**Interfaces:**
- Consumes: `canaisDoRecibo` e textos (T6); `sendEmail` de `../email.js`; `enviarWhatsapp`/`enviarDocumentoWhatsApp` de `../whatsapp.js`; `normalizarTelefoneWhatsapp`.
- Produces: `entregarRecibo(supabase, reciboId: number, injetados?: { enviarEmail?, enviarDocumento?, enviarTexto? }): Promise<{ email: Estado, whatsapp: Estado, copia: Estado }>` com `Estado = "pulado"|"enviado"|"falhou"`. **Nunca lança.** Cada canal é reivindicado antes do envio por `update` condicional em `enviada_email_em`/`enviada_whatsapp_em`/`copia_profissional_em IS NULL` e liberado se o envio falhar (mesmo padrão de `reivindicar`/`liberar` em `web/lib/nfse-entrega.js`). Só entrega com `status === "emitido"`, `pdf_base64` presente e `ambiente === "producao"`. Opt-in do WhatsApp lido de `Paciente.whatsapp_lembrete_opt_in` (paciente beneficiário). E-mail do profissional vem de `Usuarios.email`; nome de `Usuarios.nome`. Anexo: `recibo-receita-saude.pdf` (base64). `ultimo_erro` grava as falhas e é limpo quando tudo o que foi tentado deu certo.

- [ ] **Step 1: Escrever os testes** no estilo de `web/lib/nfse-entrega.test.mjs`: produção com pagador com e-mail e profissional com e-mail → e-mail ao pagador com 1 anexo PDF **e** e-mail separado ao profissional; `enviada_email_em` e `copia_profissional_em` preenchidos; segunda chamada → tudo `"pulado"` (nada reenviado); **Review Focus 2:** recibo `ambiente:"sandbox"` → tudo `"pulado"`, nenhum envio; pagador sem e-mail → `email:"pulado"` mas `copia:"enviado"`; falha do e-mail ao pagador → `email:"falhou"`, `enviada_email_em` volta a `null`, `ultimo_erro` preenchido, e a **cópia ainda é enviada** (canais independentes); duas chamadas concorrentes → um envio por canal; WhatsApp só com opt-in e telefone válido, enviado como documento PDF.
- [ ] **Step 2: Rodar** `node --test lib/receita-saude/entrega.test.mjs` → FAIL.
- [ ] **Step 3: Implementar** `entrega.js`.
- [ ] **Step 4: Rodar** → PASS.
- [ ] **Step 5: Conectar à rota do callback** (T9): em `after()`, depois do 200 de uma emissão aplicada, chamar `entregarRecibo(admin, receiptId)`; falha só vira log.
- [ ] **Step 6: Commit** — `feat(receita-saude): entrega do recibo ao pagador e cópia ao profissional`.

---

### Task 11: Varredura horária

**Files:**
- Create: `web/lib/receita-saude/processar.js`, `web/lib/receita-saude/varredura.js`, `web/app/api/receita-saude/processar/route.js`, `scripts/n8n-receita-saude-processar/01-workflow.mjs`
- Test: `web/lib/receita-saude/processar.test.mjs`, `web/lib/receita-saude/varredura.test.mjs`

**Interfaces:**
- Consumes: `criarRecibosElegiveis`/`enviarRecibo` (T8), `entregarRecibo` (T10), `emissorAtivoNoAmbiente` (T12), `LIMITE_TENTATIVAS_ENTREGA`, `HORAS_PROCESSANDO_PARA_ALERTA`.
- Produces (`processar.js`, imports relativos): `processarProfissional(admin, owner: string, deps: { cliente, listarLinhas, hoje: string, ambiente: string }, opcoes?: { forcar?: boolean }): Promise<{ criados: number, enviados: number }>` — lê o emissor; só age se `modo === "rebots"`, `emissorAtivoNoAmbiente`, e (`emissao_automatica` **ou** `opcoes.forcar`, que é o "Emitir todos" da tela); chama `criarRecibosElegiveis` e `enviarRecibo` para cada `fila` do profissional; **nunca lança** (falha vira log e `{ criados: 0, enviados: 0 }`). É o único ponto de criação+envio, usado pelo gatilho (T13), pela ação `emitirAgora` (T12) e pela varredura.
- Produces (`varredura.js`): `executarVarredura(admin, deps: { cliente, listarLinhas: (owner: string) => (periodo) => Promise<Linha[]>, enviarAlerta: ({ para, subject, html }) => Promise<void>, agora: Date, ambiente: string }): Promise<{ criados:number, enviados:number, entregues:number, alertas:number, esgotadas:number }>`; `deveAlertarErro(recibo)`, `deveAlertarProcessandoParado(recibo, agora)`, `deveAlertarEntregaEsgotada(recibo)` (cada uma `boolean`, falsas quando `alertada_em` já existe), `montarEmailAlertaRecibo({ tipo: "erro"|"parado"|"entrega", recibo, nomeProfissional }): { subject, html }`.
- Rota `POST /api/receita-saude/processar` com header `x-cron-secret === process.env.RECEITA_SAUDE_CRON_SECRET` (401 caso contrário), copiando a estrutura de `web/app/api/notas-fiscais/reprocessar/route.js` (alerta por `enviarEmailResend`, `alertada_em` gravado depois de qualquer tentativa, lote limitado).
- Passos da varredura: (1) para cada emissor `modo='rebots'`, `emissao_automatica` e emissor ativo no ambiente atual e sem bloqueio: `criarRecibosElegiveis`; (2) `enviarRecibo` dos `fila` (até um limite por execução); (3) `entregarRecibo` dos `emitido` de produção com canal pendente e `tentativas_entrega < 3`, incrementando `tentativas_entrega` de forma otimista; (4) alertas por e-mail ao profissional, **uma vez por recibo**, para `erro`, `processando` há mais de 26 h e entrega esgotada. **Nunca reemite sozinha** recibo em `erro` (reenvio corrigível é ação do profissional).
- `01-workflow.mjs`: cópia adaptada de `scripts/n8n-nfse-reprocessar/01-workflow.mjs` (workflow "Receita Saúde - Processar (hora em hora)", rota nova, segredo `RECEITA_SAUDE_CRON_SECRET`, `ids.json` próprio).

- [ ] **Step 1: Escrever os testes.** `processar.test.mjs` (fake T7): modo `exportacao` → nada; `emissao_automatica:false` sem `forcar` → nada, com `forcar:true` → cria e envia; emissor com `bloqueio_codigo` → nada; `emissor_ambiente` diferente do `ambiente` → nada; caso feliz → 1 recibo criado e `emitir` do cliente chamado 1 vez; `listarLinhas` que lança → resolve com `{criados:0, enviados:0}`. `varredura.test.mjs`: `deveAlertarProcessandoParado` falso com 25 h e verdadeiro com 27 h, falso se `alertada_em`; `deveAlertarErro` verdadeiro para `erro` sem `alertada_em`; `executarVarredura` com emissor em modo `exportacao` → nada criado nem enviado; emissor `emissao_automatica:false` → só entrega e alertas, nenhuma criação; recibo `erro` reenviável **não** é reenviado pela varredura; entrega esgotada (`tentativas_entrega = 3`) gera um único alerta mesmo em duas execuções; `ambiente` do recibo `sandbox` nunca é entregue.
- [ ] **Step 2: Rodar** `node --test lib/receita-saude/processar.test.mjs lib/receita-saude/varredura.test.mjs` → FAIL.
- [ ] **Step 3: Implementar** `processar.js`, `varredura.js`, a rota e o script do n8n.
- [ ] **Step 4: Rodar** → PASS; `cd web && npm run lint`.
- [ ] **Step 5: Commit** — `feat(receita-saude): varredura horária de envio, entrega e alertas`.

---

### Task 12: Emissor e ações do servidor

**Files:**
- Create: `web/lib/receita-saude/emissor.js`, `web/lib/actions/receita-saude.js`, `web/lib/data/receita-saude.js`
- Test: `web/lib/receita-saude/emissor.test.mjs`

**Interfaces:**
- Produces (`emissor.js`, testado): `checklistDoEmissor({ emissor, usuario: { cpf, crp }, ambienteApi }): { itens: { chave: string, ok: boolean, rotulo: string }[], completo: boolean, registroNormalizado: string|null }` com os itens `cpf` (CPF válido do `Usuarios.cpf`), `registro` (CRP normalizável por `normalizarRegistroCrp`), `liberado`, `procuracao` (`procuracao_declarada_em`), `duas_etapas` (`duas_etapas_conferida_em`), `termo` (`aceite_em` com `aceite_versao === TERMO_VERSAO`); `gerarIssuerCode(owner: string, versao: number): string` (`psi_<12 primeiros hex do owner>_v<versao>`); `emissorAtivoNoAmbiente(emissor, ambienteApi): boolean` (`emissor_ativo_em` preenchido, `emissor_ambiente === ambienteApi` e sem `bloqueio_codigo`); `precisaNovoIssuer(emissor, cpfAtual): boolean` (CPF diferente do `cpf_emissor` já enviado).
- Produces (`web/lib/actions/receita-saude.js`, `"use server"`; cada ação confere a sessão com `createClient()`, o plano com `PLANOS[usuario.plano].temCarneLeao` e `emissor.liberado`, e escreve com `createAdminClient()`): `alterarModo(prevState, formData)`, `registrarDeclaracoes(prevState, formData)` (procuração e duas etapas, grava as datas), `aceitarTermo(prevState, formData)`, `ativarEmissorAcao(prevState, formData)` (checklist completo → `ativarEmissor` do cliente → `emissor_ativo_em`, `emissor_ambiente`, `cpf_emissor`, `registro_emissor`, `ativado_em` na primeira ativação; CPF mudou → `issuer_versao + 1` e novo `issuer_code`, desativando o antigo; limpa `bloqueio_*`), `desativarEmissorAcao`, `alterarEmissaoAutomatica`, `emitirAgora()` ("Emitir todos": `processarProfissional(..., { forcar: true })` da T11), `cancelarReciboAcao(reciboId, motivo)`, `reenviarCorrigidoAcao(reciboId)`, `emitirDeNovoAcao(reciboId)`, `reenviarEntregaAcao(reciboId)` (atualiza o contato do pagador a partir do cadastro, zera `enviada_*_em`/`copia_profissional_em` e chama `entregarRecibo`). Todas chamam `revalidatePath("/receita-saude")` e `revalidatePath("/configuracoes/receita-saude")`.
- Produces (`web/lib/data/receita-saude.js`): `buscarEmissor()`, `listarRecibos({ limite })`, `consumoPorMes(): Promise<{ mes: string, emissoes, cancelamentos, falhas, processamentos, valorCentavos }[]>` (usa `resumirConsumo` sobre os lançamentos, paginado), `listarPendencias()` (usa `listarLinhasParaRecibo` + `agruparEmRecibos` + `validarRecibo` e devolve os grupos inválidos com motivo), `tabelaAdminDoMes(mes)` (por profissional: nome, processamentos, valorCentavos; só para admin), `alterarLiberado(owner, liberado)` (só admin).

- [ ] **Step 1: Escrever `emissor.test.mjs`:** `checklistDoEmissor` completo → `completo:true`; sem `procuracao_declarada_em` → `completo:false` e o item `procuracao` com `ok:false`; `aceite_versao` antigo → `termo` `ok:false`; CRP `"123"` → `registro` `ok:false`; `gerarIssuerCode("0123abcd-0000-4000-8000-000000000001", 2)` → `"psi_0123abcd0000_v2"`; `emissorAtivoNoAmbiente` falso com `emissor_ambiente:"sandbox"` e `ambienteApi:"producao"`, falso com `bloqueio_codigo:"39"`, verdadeiro no caso normal; `precisaNovoIssuer` verdadeiro só com CPF diferente.
- [ ] **Step 2: Rodar** `node --test lib/receita-saude/emissor.test.mjs` → FAIL.
- [ ] **Step 3: Implementar** `emissor.js`; depois as ações e leituras (sem teste de unidade: dependem de sessão; ficam cobertas pelo smoke da Tarefa 18). Ler o guia de Server Actions em `web/node_modules/next/dist/docs/` antes.
- [ ] **Step 4: Rodar** o teste → PASS; `cd web && npm run lint && npm run build`.
- [ ] **Step 5: Commit** — `feat(receita-saude): emissor, checklist e ações do profissional`.

---

### Task 13: Gatilho depois do recebimento

**Files:**
- Create: `web/lib/receita-saude/gatilho.js`
- Modify: `web/lib/actions/recebimentos.js` (`registrarRecebimentoIndividual`, `registrarRecebimentoLote`, `usarCreditoNaSessao`), `web/lib/actions/cobrancas.js` (`receberCobranca`)

**Interfaces:**
- Consumes: `processarProfissional` (T11), `criarClienteDoAmbiente`/`ambienteDaApi` (T7), `listarLinhasParaRecibo` (T5), `hojeISO()`.
- Produces: `dispararAposRecebimento(owner: string): Promise<void>` em `gatilho.js` (usa o alias `@/` e `createAdminClient()`; **nunca lança**): monta o client service-role, o cliente da Rebots, `listarLinhas = (periodo) => listarLinhasParaRecibo({ ...periodo }, { supabase: admin, ownerId: owner })` e chama `processarProfissional`. Não tem teste de unidade: toda a decisão está em `processar.js` (testado na T11); este arquivo só liga as dependências reais.
- Nas quatro ações: logo depois de o recebimento ser gravado com sucesso, `after(() => dispararAposRecebimento(owner))` (mesmo padrão de `emitirNotaAposRecebimento` em `receberCobranca`; `owner` é o id do usuário da sessão). Falha só vira log; o resultado do recebimento nunca muda. Pagamentos que entram por RPC fora do app (agente do WhatsApp) não passam por aqui: a varredura da T11 os pega.

- [ ] **Step 1: Escrever `gatilho.js`** e ligar nas quatro ações (ler o guia de `after()` em `web/node_modules/next/dist/docs/`).
- [ ] **Step 2: Verificar:** `cd web && npm run lint && npm run build` sem erro. O comportamento ponta a ponta (recebimento → recibo criado e enviado) é conferido no ensaio da Tarefa 18, passo 7.
- [ ] **Step 3: Commit** — `feat(receita-saude): emitir automaticamente depois de registrar o recebimento`.

---

### Task 14: Tela de configuração

**Files:**
- Create: `web/app/(app)/(gestao)/configuracoes/receita-saude/page.js`, `web/components/ReceitaSaudeConfigForm.js` (e componentes menores se passar de ~200 linhas), `web/lib/receita-saude/termo.js` (texto do termo e do passo a passo)
- Modify: `web/components/SidebarNav.js` (item em "Configurações": `{ href: "/configuracoes/receita-saude", label: "Receita Saúde", Icone: IconeRecibo, pro: true }`)

**Interfaces:**
- Consumes: `buscarEmissor`, `checklistDoEmissor`, as ações da T12, `buscarUsuarioAtual`, `PLANOS[...].temCarneLeao`, `AvisoRecursoPago`.
- Comportamento: plano sem Carnê-Leão → `AvisoRecursoPago recurso="O Receita Saúde automático"`; sem `liberado` → texto "Solicite a liberação deste recurso" (sem checklist); com `liberado`: escolha do modo (Exportação | Emissão automática); em Rebots, checklist com os 6 itens e o passo a passo (CPF e CRP, gov.br prata/ouro, cadastro no Carnê-Leão do ano, procuração no e-CAC para a PsiAgente com a opção "IRPF - Carnê Leão Web", verificação em duas etapas desativada), termo com aceite (`TERMO_VERSAO`), botão **Ativar**, chave "emitir automaticamente", faixa de bloqueio com a ação corretiva (`interpretarStatusMessage` guarda a mensagem; mostre `bloqueio_mensagem`), faixa "SANDBOX: sem validade fiscal" quando `ambienteDaApi(REBOTS_API_URL) === "sandbox"`. Texto do termo e do passo a passo revisados pelo dono antes da etapa 2.
- Seguir as classes e o padrão visual de `configuracoes/nfse/page.js` e seus formulários (`useActionState`), sem inventar estilo novo.

- [ ] **Step 1: Escrever a página e os formulários** conforme o comportamento acima.
- [ ] **Step 2: Verificar com build e Playwright CLI** (build + standalone, nunca dev; ver Global Constraints): como profissional de teste **sem** `liberado` → vê "Solicite a liberação"; com `liberado` (marcar por script contra banco de teste/seed local) → vê modo, checklist com itens pendentes e **Ativar** desabilitado; completar declarações e termo → **Ativar** habilitado; faixa SANDBOX visível. Plano sem Carnê-Leão → aviso de recurso pago. Capture uma captura de tela por estado.
- [ ] **Step 3: `cd web && npm run lint && npm run build`** sem erro.
- [ ] **Step 4: Commit** — `feat(receita-saude): tela de configuração com checklist e ativação`.

---

### Task 15: Tela de acompanhamento e consumo

**Files:**
- Create: `web/app/(app)/(gestao)/receita-saude/page.js`, `web/components/ReceitaSaudeRecibos.js`, `web/components/ReceitaSaudeConsumo.js`
- Modify: `web/components/SidebarNav.js` (item "Receita Saúde" visível só quando o modo é Rebots; se o menu é estático, mostrar sempre com `pro: true` e a própria página redireciona para a configuração quando o modo for exportação)

**Interfaces:**
- Consumes: `buscarEmissor`, `listarRecibos`, `consumoPorMes`, `listarPendencias` e as ações da T12.
- Comportamento: cartão do mês atual ("Processamentos: N · Valor: R$ X,XX" com `formatarMoeda` de `web/lib/formatar-moeda.js`; texto "R$ 0,31 por emissão ou cancelamento" — **sem** franquia, sem "excedente", sem pacote), os que falharam à parte, meses anteriores em lista; pendências (sem CPF, pagador igual ao emissor, bloqueio do emissor) com o motivo e o link para corrigir o cadastro; lista de recibos com status (fila/processando/emitido/erro/cancelando/cancelado), pagador, valor, data e ações: ver PDF (rota/Server Action que devolve `pdf_base64`), reenviar ao pagador, **Emitir** e **Emitir todos** quando a chave automática está desligada, reemitir quando `erro_reenviavel`, **Emitir de novo** quando erro definitivo ou cancelado, **Cancelar** com aviso de que conta como processamento (R$ 0,31) e do prazo de 10 dias. Recibos `sandbox` com selo "SANDBOX" e fora dos totais. Erros mostram `erro_mensagem` em português.
- Rota do PDF: `GET /receita-saude/[id]/pdf` conferindo `owner` pela sessão (RLS), `Content-Type: application/pdf`.

- [ ] **Step 1: Escrever a página, os componentes e a rota do PDF.**
- [ ] **Step 2: Verificar com Playwright CLI** (build + standalone): seed fictício com um recibo `emitido` (com PDF mínimo válido em base64), um `erro` definitivo e um `fila`; conferir que os totais do mês batem com os lançamentos semeados, que recibo `sandbox` não entra no total, que **Cancelar** pede confirmação e mostra o aviso de R$ 0,31 e que o PDF abre. Limpar o seed.
- [ ] **Step 3: `cd web && npm run lint && npm run build`.**
- [ ] **Step 4: Commit** — `feat(receita-saude): tela de acompanhamento, consumo mensal e ações`.

---

### Task 16: Administração

**Files:**
- Create: `web/app/(app)/admin/receita-saude/page.js`, `web/components/AdminReceitaSaudeTabela.js`
- Modify: o menu/abas da área de administração (seguir como `app/(app)/admin/profissionais` e `components/SidebarNav.js` expõem "Administração"; acrescentar o link "Receita Saúde")

**Interfaces:**
- Consumes: `tabelaAdminDoMes(mes)`, `alterarLiberado(owner, liberado)` (T12), checagem de admin usada nas demais páginas de `admin/`.
- Comportamento: tabela do mês por profissional (nome, modo, processamentos, valor em reais) com seletor de mês, totais no rodapé, e botão **Liberar/Bloquear** por profissional. Apenas admin (reaproveitar a guarda de `admin/layout.js`).

- [ ] **Step 1: Escrever a página e o componente.**
- [ ] **Step 2: Verificar com Playwright CLI** como admin (tabela e botão alteram `liberado`) e como não admin (redirecionado como nas outras páginas de `admin/`).
- [ ] **Step 3: `cd web && npm run lint && npm run build`.**
- [ ] **Step 4: Commit** — `feat(receita-saude): tabela do mês e liberação por profissional no admin`.

---

### Task 17: Exportação não repete o que a Rebots emitiu

**Files:**
- Modify: `web/lib/receita-saude/agrupamento.js`, `web/lib/data/carne-leao.js`, `web/app/(app)/(gestao)/carne-leao/page.js` (aviso)
- Test: `web/lib/receita-saude/agrupamento.test.mjs` (acrescentar casos)

**Interfaces:**
- Produces: `linhaOcupadaPorRecibo(linha: { reciboId: number|null, reciboStatus: string|null }): boolean` em `agrupamento.js` (`reciboStatus` dentro de `STATUS_QUE_OCUPAM`); `carne-leao.js` a importa por caminho relativo (`../receita-saude/agrupamento.js`) para excluir essas linhas da exportação (manual e automática). `resolverRecebimentoSessao` passa a devolver `reciboStatus` (select com o embed do recibo pela FK `recibo_receita_saude`, ex.: `Recibo:ReciboReceitaSaude!recibo_receita_saude(status)`).
- Comportamento: linha com recibo ativo (`fila`/`processando`/`emitido`/`cancelando`) fica fora do arquivo do Carnê-Leão (evita emitir por Rebots **e** por arquivo); recibo `erro` ou `cancelado` não a prende (o profissional pode exportar a linha manualmente se preferir). Em modo `rebots`, `/carne-leao` mostra o aviso "Seus recibos estão sendo emitidos automaticamente; o arquivo serve só para conferência", com link para `/receita-saude`.

- [ ] **Step 1: Escrever os testes** em `agrupamento.test.mjs`: `linhaOcupadaPorRecibo({reciboId:7, reciboStatus:"emitido"})` → `true`; `"fila"`, `"processando"`, `"cancelando"` → `true`; `"erro"` e `"cancelado"` → `false`; `{reciboId:null, reciboStatus:null}` → `false`.
- [ ] **Step 2: Rodar** `node --test lib/receita-saude/agrupamento.test.mjs` → FAIL.
- [ ] **Step 3: Implementar** a função, ligar em `carne-leao.js` (filtro em `listarPagamentosElegiveis`, `buscarPagamentosPorIds`) e o aviso na página.
- [ ] **Step 4: Rodar** → PASS; `cd web && node --test lib/*.test.mjs lib/receita-saude/*.test.mjs` sem regressão; `npm run build`.
- [ ] **Step 5: Verificação:** no standalone com profissional em modo `rebots` (seed), `/carne-leao` mostra o aviso e o arquivo gerado **não** traz o pagamento que tem recibo `emitido`.
- [ ] **Step 6: Commit** — `feat(receita-saude): exportação do Carnê-Leão não repete recibos emitidos pela Rebots`.

---

### Task 18: Scripts de operação, smoke no sandbox e etapa 1

**Files:**
- Create: `scripts/receita-saude-registrar-callback.mjs`, `scripts/receita-saude-enviar-certificado.mjs`, `scripts/smoke_receita_saude_sandbox.mjs`, `docs/receita-saude-operacao.md`

**Interfaces:**
- Consumes: `criarClienteRebots`/`criarArmazemDeToken` (T7) importados de `../web/lib/receita-saude/` (ES modules, sem alias).
- `receita-saude-registrar-callback.mjs <ambiente>`: lê `REBOTS_API_URL`, `REBOTS_IDENTIFICADOR`, `REBOTS_MASTER_KEY` e o token de callback do ambiente (`REBOTS_CALLBACK_TOKEN_SANDBOX` ou `_PRODUCAO`) e a URL pública `APP_BASE_URL`; chama `registrarCallback({ url: APP_BASE_URL + "/api/receita-saude/callback", token })`. Idempotente. Recusa rodar com `ambiente` diferente do indicado pela `REBOTS_API_URL`.
- `receita-saude-enviar-certificado.mjs <caminho.pfx>`: lê a senha de `REBOTS_CERT_SENHA` (nunca de argumento), envia o A1 da PsiAgente. **Só em produção** (recusa com a API de sandbox, onde o certificado não é exigido).
- `smoke_receita_saude_sandbox.mjs`: contra o sandbox real e o app publicado (`APP_BASE_URL`), com CPFs e registro fictícios: ativa emissor de teste, cria recibo direto pela Rebots, espera o callback chegar ao app (poll no banco por `ReciboReceitaSaude.status = 'emitido'`, até 60 s), confere o lançamento de consumo `sandbox`, cancela, confere `cancelado`, termina com `DELETE /sandbox/reset` e remove as linhas de teste do banco. Não imprime chave, token nem CPF.
- `docs/receita-saude-operacao.md`: passo a passo do dono (contrato, liberar a rota de emissão `AUTH_ERROR_009`, subir o certificado, registrar callback, ler a caixa postal e-CAC da empresa, rodar a varredura), sem segredos.

- [ ] **Step 1: Escrever os três scripts** e a doc.
- [ ] **Step 2: Verificação local dos scripts sem efeito:** `node scripts/receita-saude-registrar-callback.mjs producao` com `REBOTS_API_URL` de sandbox → recusa com mensagem clara (código de saída ≠ 0, sem chamada de rede).
- [ ] **Step 3: Commit** — `feat(receita-saude): scripts de operação e smoke contra o sandbox`.
- [ ] **Step 4 (etapa 1, com o dono): aplicar a migration** — `node scripts/aplicar_migration.mjs supabase/migrations/20261221000001_receita_saude.sql`, depois conferir pela API/SQL que as tabelas existem com RLS.
- [ ] **Step 5 (etapa 1): variáveis de ambiente do app** no EasyPanel (o dono ou por acesso já existente): `REBOTS_API_URL` (sandbox), `REBOTS_IDENTIFICADOR`, `REBOTS_MASTER_KEY`, `REBOTS_CALLBACK_TOKEN_SANDBOX` (gerar valor aleatório novo), `RECEITA_SAUDE_CRON_SECRET`. Deploy do app (feito pelo dono, como nos demais).
- [ ] **Step 6 (etapa 1): registrar o callback do sandbox** com `node scripts/receita-saude-registrar-callback.mjs sandbox`; criar o workflow do n8n com `node scripts/n8n-receita-saude-processar/01-workflow.mjs`.
- [ ] **Step 7 (etapa 1): rodar o smoke** `node scripts/smoke_receita_saude_sandbox.mjs` → `SMOKE OK`; depois ensaio pela interface, com a conta de teste do dono marcada `liberado`: ativar, registrar um recebimento de paciente fictício com documento "recibo", ver o recibo emitido no sandbox, cancelar, conferir que **nada** chegou a paciente/profissional (sandbox) e que o consumo de produção continua zerado.
- [ ] **Step 8: Fechamento da etapa 1** — atualizar a memória do projeto com o estado e o que falta (etapa 2 depende dos itens do dono e das respostas da Rebots: 255 = Psicólogo, procuração para CNPJ, se callback com erro é cobrado, piso de 10 emissores).

---

## Etapa 2 (fora deste plano de código)

Troca `REBOTS_API_URL` para a API de produção, `REBOTS_MASTER_KEY` e `REBOTS_IDENTIFICADOR` de produção, registra o callback de produção (`... producao`), sobe o certificado (`receita-saude-enviar-certificado.mjs`), libera um profissional piloto e acompanha. Cada emissor precisa ser **reativado** (o `emissor_ambiente` passa a divergir e a tela pede nova ativação). Só começa com os itens do dono e as respostas da Rebots registrados no spec.
