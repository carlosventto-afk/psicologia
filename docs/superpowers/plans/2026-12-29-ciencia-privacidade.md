# Ciência da privacidade Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans.

**Goal:** Registrar a ciência da Política de Privacidade pelo paciente (link) ou pela profissional (manual), sem bloquear nada.
**Architecture:** tabela append-only + duas RPCs security definer; função pura de status; UI no formulário do link e na aba Dados.
**Tech Stack:** Supabase/Postgres, Next.js 16 server actions, node:test, Playwright smoke.
**Spec:** docs/superpowers/specs/2026-12-29-ciencia-privacidade-design.md

## Global Constraints
- Dados de teste fictícios (repo público). Migration ensaiada em bloco único com rollback. Nada bloqueia por falta de ciência.

## Review Focus
- Envio sem ciência, sem versão ou responsável sem nome deve ser rejeitado pelo servidor.
- Profissional de outro dono não registra nem lê ciência.
- Anônimo não lê a tabela.

### Task 1: Migration + ensaio
**Files:** Create `supabase/migrations/20261229000001_ciencia_privacidade.sql`, `web/scripts/ensaio-ciencia-privacidade.mjs`
**Produces:** tabela `CienciaPrivacidade`; `enviar_proposta_completar_cadastro(text,text,text,text,text,text,date,text,jsonb,jsonb)` (anon+authenticated); `registrar_ciencia_manual(bigint,text,text,text) returns void` (authenticated).
- [ ] Ensaio RED (rollback): envio sem ciência falha; falha sem versão; responsável sem nome falha; envio válido grava 1 ciência `link`; manual do dono grava `manual`; manual de outro usuário falha; anon não lê a tabela.
- [ ] Escrever a migration; ensaio GREEN; commit.

### Task 2: statusCiencia
**Files:** Create `web/lib/ciencia-privacidade.js`, `web/lib/ciencia-privacidade.test.mjs`
**Produces:** `statusCiencia(registros, versaoAtual) -> {estado:'pendente'|'ciente'|'versao_anterior', ultima|null}`; `rotuloMetodo(m)`; `rotuloDeclarante(r)`.
- [ ] Testes (vazio→pendente; mais recente na versão atual→ciente; versão antiga→versao_anterior; ordem por registrado_em) RED→GREEN; commit.

### Task 3: Fluxo do link
**Files:** Modify `web/lib/actions/completar-cadastro.js` (mensagem `CIENCIA_OBRIGATORIA`, envia `p_ciencia`), `web/components/CompletarCadastroForm.js`
- [ ] Formulário com declarante, nome e checkbox `required`; ação monta `p_ciencia {ciente:true, versao:VERSAO_TEXTO, declarante, nome}`; lint; commit.

### Task 4: Ficha do paciente + smoke + docs
**Files:** Create `web/lib/data/ciencia-privacidade.js`, `web/components/CienciaPrivacidadePaciente.js`, `web/lib/actions/ciencia-privacidade.js`, `web/scripts/smoke-ciencia-privacidade.mjs`; Modify aba Dados em `web/app/(app)/(gestao)/pacientes/[id]/page.js`, `docs/status-implementacao.md`
- [ ] Selo + botão manual; build; smoke em preview; aplicar migration em produção; commit; PR.
