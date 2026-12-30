# Direitos do titular e guarda Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans.

**Goal:** Exportar dados do paciente, bloquear eliminação clínica antes de 20 anos e anonimizar depois.
**Architecture:** função pura de situação da guarda + 3 RPCs security definer + tabela de eventos; exportação por página imprimível e rota JSON.
**Tech Stack:** Supabase/Postgres, Next.js 16 (ler `node_modules/next/dist/docs/` antes de rotas/route handlers), node:test, Playwright smoke.
**Spec:** docs/superpowers/specs/2026-12-29-titular-e-guarda-design.md

## Global Constraints
- Prazo padrão `PRAZO_GUARDA_ANOS = 20` (constante única; a RPC recebe o prazo como parâmetro com o mesmo default). Dados de teste fictícios. Migration ensaiada em bloco único com rollback (dados de teste com datas antigas só dentro do bloco). Sem `process.exit()` nos scripts. Arquivos usam CRLF.

## Review Focus
- Anonimizar com paciente ativo, ou com prazo não vencido, ou por outro profissional: recusado no servidor.
- Prazo contado do ÚLTIMO registro (sessão recente de paciente antigo reinicia a guarda).
- Exportação nunca inclui dado de outro paciente nem de outro profissional.
- Paciente só com anamnese não pode mais ser excluído.
- Anonimização não apaga sessões, cobranças nem recibos.

### Task 1: Migration + ensaio
**Files:** Create `supabase/migrations/20261229000002_titular_e_guarda.sql`, `web/scripts/ensaio-titular-guarda.mjs`
**Produces:** tabela `EventoTitular`; `ultimo_registro_clinico(bigint) returns timestamptz`; `registrar_exportacao_paciente(bigint) returns void`; `anonimizar_paciente(bigint, int default 20) returns void` (todas authenticated, checam dono/admin).
- [ ] Ensaio RED (rollback): último registro = sessão mais recente; paciente ativo → `GUARDA_VIGENTE`/`PACIENTE_ATIVO` recusado; desativado com sessão de 1 ano → recusado; com último registro há 21 anos e desativado → anonimiza (nome "Paciente anonimizado #id", cpf/telefone/email nulos, anamnese apagada, `anotacoes` nulo, sessão e cobrança continuam, evento `anonimizacao` gravado); outro dono → `PACIENTE_NAO_ENCONTRADO`; `registrar_exportacao_paciente` grava evento; anon sem acesso à tabela; escrita direta em `EventoTitular` negada.
- [ ] Migration; ensaio GREEN (incluindo reaplicar); commit.

### Task 2: guarda.js
**Files:** Create `web/lib/guarda.js`, `web/lib/guarda.test.mjs`
**Produces:** `PRAZO_GUARDA_ANOS`; `situacaoGuarda({ temConteudoClinico, ativo, ultimoRegistro, hoje }) -> { estado: 'livre'|'em_guarda'|'vencido_ativo'|'anonimizavel', liberaEm: Date|null }`; `montarExportacao(dados) -> objeto` sem campos `owner`.
- [ ] Testes: sem conteúdo → livre; conteúdo e 19 anos → em_guarda com `liberaEm`; 21 anos e ativo → vencido_ativo; 21 anos e desativado → anonimizavel; exatamente 20 anos → anonimizavel; `montarExportacao` remove `owner` em todos os níveis. RED→GREEN; commit.

### Task 3: Dados, ações e exclusão mais estrita
**Files:** Create `web/lib/data/titular.js` (`buscarGuardaPaciente(id)`, `buscarDadosParaExportacao(id)`), `web/lib/actions/titular.js` (`anonimizarPaciente(id)`); Modify `web/lib/actions/pacientes.js` (`excluirPaciente` recusa quando há anamnese, com mensagem sobre guarda), `web/lib/data/pacientes.js` (`verificarVinculosPaciente` inclui anamnese).
- [ ] Teste do `verificarVinculosPaciente` não existe; cobrir pelo smoke. Lint; commit.

### Task 4: Exportação e tela
**Files:** Create `web/app/(app)/(gestao)/pacientes/[id]/exportar/page.js` (imprimível, chama `registrar_exportacao_paciente`), `.../exportar/json/route.js` (download com `Content-Disposition`, registra evento), `web/components/GuardaPaciente.js`; Modify aba Dados da ficha; `web/scripts/smoke-titular-guarda.mjs`; `docs/status-implementacao.md`.
- [ ] Smoke em preview (usuário descartável): exportar JSON só traz o próprio paciente e contém sessão e anotação; página imprimível abre; exclusão de paciente só com anamnese recusada; paciente recente aparece "em guarda" sem botão de anonimizar; eventos gravados; sem resíduo.
- [ ] Build, suíte, aplicar migration em produção (modo `aplicar`), PR.
