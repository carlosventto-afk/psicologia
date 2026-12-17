# Cobrança do pagador: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Execução na própria sessão, tarefa a tarefa.

**Goal:** uma só cobrança com os atendimentos do responsável que também é paciente e dos dependentes dele.

**Architecture:** o principal fica em `PacienteResponsavelFinanceiro`. As regras ficam puras em `web/lib/` e valem na tela (prévia) e no servidor (recalcula tudo). `criar_cobranca` não muda.

**Tech Stack:** Next 16.2, React 19, Supabase, `node --test`, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-16-cobranca-do-pagador-design.md`

## Global Constraints

- O documento é sempre o do pagador, quando ele também é paciente.
- Os recebimentos de cobrança seguem o documento da cobrança; os avulsos, o do cadastro.
- Migration em produção só com autorização do usuário, antes do deploy do app.
- Repositório público: só dados fictícios em testes e documentos.

## Review Focus

- Mês em que só o dependente tem sessão: documento do pagador, cobrança no nome do dependente (Tarefa 2).
- Sessão mais antiga é do dependente: a cobrança continua no nome do pagador (Tarefa 2).
- Escolha enviada que não é responsável do paciente: fica de fora, nunca cai no principal (Tarefa 2).
- Nota por sessão: a da mãe não cita ninguém; a do filho cita o filho (Tarefa 3).
- Recebimento sem cobrança de paciente "recibo": continua no Receita Saúde (Tarefa 3).

### Tarefa 1: banco
**Files:** `supabase/migrations/20261216000002_responsavel_principal.sql`
**Produces:** coluna `principal`; rpc `definir_responsavel_principal(p_paciente bigint, p_responsavel bigint)`; erros com prefixo `COBRANCA: `.
- [ ] Escrever a migration e ensaiar num único bloco desfeito: trocar o principal, remover, recusar vínculo inexistente e outro dono.

### Tarefa 2: regras da cobrança
**Files:** `web/lib/cobranca.js`, `web/lib/cobranca.test.mjs`
**Produces:**
- `escolherResponsavel(responsaveis, escolhidoId)`: sem escolha, usa o `principal`
- `documentoDaCobranca(pagador, { tipoDocumento, emissaoPor })` devolve o mesmo formato
- `pacientePrincipal(sessoes, pacienteDoPagador)`
- `planoDeCobrancasDoMes(grupos, hoje, { escolhas, separados })` devolve `{ cobrancas, conjuntas, comEscolha, deFora, qtdSessoes, total, qtdFuturas }`
- `documentoDoRecebimento({ cobranca, documentoPaciente })`
- [ ] Testes, ver falhar, implementar, ver passar, commit.

### Tarefa 3: nota, Receita Saúde e envio
**Files:** `web/lib/nota-fiscal.js`, `web/lib/nfse-emissao.js`, `web/lib/cobranca-envio.js`, `web/lib/recebimento-documento.js`, `web/lib/data/{carne-leao,notas-fiscais,cobrancas,responsaveis-financeiros}.js` e testes
**Produces:** `descricaoDaNota({ ..., tomadorPacienteId })`; `cpfDoPagador({ responsavel, paciente })`; responsável com `principal`, `paciente_vinculado`, `documento` e `nota_por_sessao`.
- [ ] Testes, ver falhar, implementar, ver passar, commit.

### Tarefa 4: ações e telas
**Files:** `web/lib/actions/{cobrancas,responsaveis-financeiros}.js`, `web/components/{GerarTodasCobrancas,NovaCobrancaMesForm,AgruparSessoesForm,ResponsaveisFinanceirosPaciente,RecebimentoIndividualForm,RecebimentoLoteForm,RegistroAtendimentoForm}.js`, `cobrancas/nova/page.js`, `pacientes/[id]/page.js`
**Campos:** `responsavel_<paciente>`, `salvar_<paciente>`, `separar_<responsavel>` (gerar todas); `juntar_<responsavel>`, `tipo_grupo_<responsavel>`, `emissao_grupo_<responsavel>`, `salvar_<paciente>` (nova cobrança).
- [ ] Implementar, lint, build, commit.

### Tarefa 5: smoke
**Files:** `web/scripts/smoke-cobranca-do-pagador.mjs`
- [ ] Com a migration aplicada: guardar o principal, gerar a cobrança única, separar, desfazer, "Nova cobrança", ficha. Rodar também `smoke-cobranca-gerar-todas` e `smoke-cobranca-junta`.
