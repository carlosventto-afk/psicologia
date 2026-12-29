# Retenção do histórico do agente e transparência Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Apagar automaticamente o histórico de conversa (30 dias) e o log (90 dias) do agente de WhatsApp e publicar Política de Privacidade e Termo de Operador.

**Architecture:** Uma migration cria a coluna de data, a função de expurgo e o agendamento `pg_cron`. Duas páginas estáticas leem a lista de suboperadores de um módulo único, testável.

**Tech Stack:** Postgres/Supabase (`pg_cron`), Next.js 16 (app router), `node:test`, Playwright (smoke).

**Spec:** `docs/superpowers/specs/2026-12-28-retencao-e-transparencia-design.md`

## Global Constraints

- 30 dias para `n8n_chat_histories`, 90 dias para `agent_audit_log`; job diário `0 6 * * *` (03:00 de Brasília), nome `expurgo-historico-agente`.
- As tabelas do agente seguem sem acesso para `anon` e `authenticated`; a função só executa para `service_role`.
- Migration em `supabase/migrations/20261228000001_expurgo_historico_agente.sql`; ensaio contra produção em **um único bloco** com rollback, com `lock_timeout` curto; nunca uma ida e volta por verificação.
- Textos jurídicos saem como **minuta** (aviso visível na página); a lista de suboperadores precisa de conferência do dono.
- Commits em conventional commits com a linha `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`; sem push sem pedido.
- Testes só com dados fictícios (o repositório é público).

## Review Focus

1. n8n insere em `n8n_chat_histories` sem informar data: a linha nova deve receber `criado_em = now()` (Task 1).
2. Limite exato: linha de 29 dias fica, de 31 dias sai; log de 89 fica, de 91 sai (Task 1).
3. `anon` e `authenticated` não executam a função de expurgo (Task 1).
4. Reaplicar a migration não duplica o job nem a coluna (Task 1).
5. `/privacidade` e `/termos-operador` abrem sem login e sem rolagem horizontal a 375px (Task 3).

---

### Task 1: Expurgo no banco

**Files:**
- Create: `supabase/migrations/20261228000001_expurgo_historico_agente.sql`
- Create: `web/scripts/ensaio-expurgo-historico.mjs`

**Interfaces:**
- Produces: `public.expurgar_historico_agente(p_dias_chat int default 30, p_dias_auditoria int default 90) returns jsonb` com chaves `chat` e `auditoria` (linhas apagadas, inteiros); coluna `n8n_chat_histories.criado_em timestamptz not null default now()`.

- [ ] **Step 1: Escrever o ensaio que falha.** `scripts/ensaio-expurgo-historico.mjs` abre uma conexão (pooler, `SUPABASE_DB_PASSWORD`), monta **uma só** string SQL `begin; set local lock_timeout='5s'; <conteúdo da migration>; <bloco DO de asserções>; rollback;` e a envia numa única `query`. O bloco DO insere, com `session_id` fictício `'ensaio-lgpd'`: chat com `criado_em` de 29 e de 31 dias atrás e um sem informar `criado_em`; log com 89 e 91 dias (`whatsapp_number` fictício `'5500000000000'`, `tool_name='ensaio'`). Chama a função e afirma por `raise exception` se falhar: retorno `chat = 1` e `auditoria = 1` para as linhas de ensaio (filtrar contagens por esses marcadores), sobraram 2 de chat (29 dias e o sem data) e 1 de log (89 dias); `has_function_privilege` é falso para `anon` e `authenticated`; `cron.job` tem exatamente 1 linha com `jobname='expurgo-historico-agente'` e `schedule='0 6 * * *'`; reaplicar o texto da migration dentro do bloco não gera erro nem segundo job. Notices vão para o console.
- [ ] **Step 2: Rodar o ensaio e ver falhar.** `cd web && node --env-file=.env.local scripts/ensaio-expurgo-historico.mjs` — esperado: falha por função inexistente (migration vazia).
- [ ] **Step 3: Escrever a migration.** `create extension if not exists pg_cron`; `alter table public.n8n_chat_histories add column if not exists criado_em timestamptz not null default now()` + `create index if not exists n8n_chat_histories_criado_em_idx`; a função `security definer`, `set search_path = public`, que apaga com `criado_em < now() - make_interval(days => p_dias_...)` e devolve `jsonb_build_object('chat', n, 'auditoria', m)` via `get diagnostics`; `revoke all ... from public, anon, authenticated` e `grant execute ... to service_role`; `cron.schedule('expurgo-historico-agente', '0 6 * * *', $$select public.expurgar_historico_agente()$$)` (mesmo nome atualiza em vez de duplicar). Comentário no topo explicando 30/90 dias e a data nova das linhas antigas.
- [ ] **Step 4: Rodar o ensaio e ver passar.** Mesmo comando — esperado: todos os notices de asserção "OK", nenhum erro, e a transação revertida (conferir depois que `criado_em` não existe em produção).
- [ ] **Step 5: Commit.** `git add supabase/migrations/20261228000001_expurgo_historico_agente.sql web/scripts/ensaio-expurgo-historico.mjs` e `git commit -m "feat(lgpd): expurgo diario do historico do agente (30/90 dias)"`.

### Task 2: Conteúdo e páginas de privacidade

**Files:**
- Create: `web/lib/privacidade-conteudo.js`
- Create: `web/lib/privacidade-conteudo.test.mjs`
- Create: `web/app/privacidade/page.js`
- Create: `web/app/termos-operador/page.js`
- Modify: `web/lib/supabase/proxy.js:5-31` (incluir `"/privacidade"` em `PUBLIC_PATHS`; `"/termos-operador"` já é coberto pelo `startsWith("/termos")`)
- Modify: `web/lib/seo.js:124-130` (incluir `/privacidade` e `/termos-operador` em `sitemapSite`, `changeFrequency: "yearly"`, `priority: 0.3`)
- Modify: `web/lib/seo.test.mjs` (asserção: `sitemapSite()` contém as URLs `/privacidade` e `/termos-operador`; escrever junto do teste do Step 1)
- Modify: `web/app/page.js:319` e `web/app/comece/page.js:194` (links "Privacidade" ao lado de "Termos", só no rodapé da home e do `/comece`; o blog não tem rodapé)

**Interfaces:**
- Produces: `export const SUBOPERADORES: Array<{ nome: string, pais: string, finalidade: string, dados: string }>`; `export const RETENCAO: { chatDias: 30, auditoriaDias: 90 }`; `export const VERSAO_TEXTO = "2026-12-28"`.

- [ ] **Step 1: Escrever o teste que falha** (`lib/privacidade-conteudo.test.mjs`, `node:test`): todo suboperador tem `nome`, `pais`, `finalidade` e `dados` não vazios; existe um com nome contendo `Gemini` e país `Estados Unidos`; existe `Supabase`; `RETENCAO` é `{ chatDias: 30, auditoriaDias: 90 }`; nomes sem repetição.
- [ ] **Step 2: Rodar e ver falhar.** `cd web && node --test lib/privacidade-conteudo.test.mjs` — esperado: módulo inexistente.
- [ ] **Step 3: Implementar `privacidade-conteudo.js`** com a lista: Supabase (banco e login; região São Paulo), VPS própria com EasyPanel (hospedagem do app, Evolution API e n8n; Brasil), Google Gemini (interpretação das mensagens do agente; Estados Unidos), Resend (e-mails; Estados Unidos), Asaas (assinaturas; Brasil), Rebots (Receita Saúde; Brasil), provedores de NFS-e e governo (emissão de notas; Brasil). Marcar no comentário do módulo que países e dados precisam de conferência do dono.
- [ ] **Step 4: Rodar e ver passar.** Mesmo comando — esperado: todos passam.
- [ ] **Step 5: Escrever as duas páginas** no estilo de `app/termos/page.js` (card, `page-title`, `metadata` com `title`/`description`/`alternates.canonical`), lendo `SUBOPERADORES`, `RETENCAO` e `VERSAO_TEXTO`. `/privacidade`: quem é controlador (o profissional) e operador (PsiAgente), dados tratados (cadastro, financeiro/fiscal, prontuário), bases legais (execução de contrato e tutela da saúde pelo profissional), suboperadores em tabela com rolagem interna no celular, retenção (30/90 dias do agente; prontuário conforme a entrega 3), direitos do titular exercidos via o profissional, contato (e-mail de suporte já usado no site). `/termos-operador`: tratamento só sob instrução do profissional, sigilo, medidas de segurança, suboperadores e aviso de mudança, devolução e eliminação ao fim do contrato, notificação de incidente. Faixa no topo de ambas: "Minuta — em revisão jurídica".
- [ ] **Step 6: Registrar as rotas e os links** (proxy, `sitemapSite`, rodapés) conforme **Files**.
- [ ] **Step 7: Rodar os testes e o lint.** `cd web && node --test lib/*.test.mjs && npx eslint app/privacidade app/termos-operador lib/privacidade-conteudo.js` — esperado: sem falhas nem erros.
- [ ] **Step 8: Commit.** `git commit -m "feat(lgpd): politica de privacidade e termo de operador"`.

### Task 3: Aplicação, smoke e PR

**Files:**
- Create: `web/scripts/smoke-privacidade.mjs`

- [ ] **Step 1: Escrever o smoke** (Playwright, sem login, `BASE` por variável): `/privacidade` e `/termos-operador` respondem 200 e mostram o `h1`; a tabela de suboperadores lista Gemini e Supabase; a faixa "Minuta" está visível; o link "Privacidade" do rodapé da home leva a `/privacidade`; a 375px `document.documentElement.scrollWidth <= window.innerWidth`; sem erros de JavaScript no console. Cookie `pv_id` fixo e apagar `VisitaPagina` por esse `sessao_id` no fim.
- [ ] **Step 2: Build e preview.** `cd web && npm run build`, copiar `public` e `.next/static` para `.next/standalone`, iniciar com `HOSTNAME=localhost` na porta 3100 (receita da memória do projeto: preview standalone); nunca o dev server.
- [ ] **Step 3: Rodar o smoke no preview.** `BASE=http://localhost:3100 node --env-file=.env.local scripts/smoke-privacidade.mjs` — esperado: todas as verificações PASS.
- [ ] **Step 4: Aplicar a migration em produção** com o mesmo script do ensaio em modo apply (um bloco, `commit` no fim, sem dados de teste dentro do bloco confirmado); conferir pela API que `cron.job` tem o job e que `n8n_chat_histories.criado_em` existe; rodar `select public.expurgar_historico_agente()` uma vez como `service_role` e anotar as contagens (esperado: `chat = 0` porque as linhas antigas ganharam a data de hoje).
- [ ] **Step 5: Atualizar docs.** Registrar em `docs/status-implementacao.md` a entrega 1 e a decisão de adiar a criptografia por coluna; atualizar a memória do projeto.
- [ ] **Step 6: Commit, push da branch e abrir o PR** descrevendo que a migration já está aplicada e que as páginas dependem do deploy do dono.
