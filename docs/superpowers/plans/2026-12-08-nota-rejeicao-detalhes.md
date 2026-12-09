# Detalhes da rejeição da NFS-e — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Nota rejeitada/pendente mostra motivo + "O que fazer" de cada erro e um "Mais detalhes" com código, tentativa, data, mensagem original da SEFIN e download do XML enviado, nas telas Notas Fiscais e cobrança.

**Architecture:** Funções puras em `web/lib/nota-rejeicao.js` (testadas com `node:test`), um server component compartilhado `NotaRejeicaoDetalhe` com `<details>` nativo, e uma rota nova `GET /api/notas-fiscais/xml-enviado?id=N` que devolve `xml_dps`.

**Tech Stack:** Next.js (app router, versão com mudanças: ler `web/node_modules/next/dist/docs/` antes de escrever a rota), Supabase JS, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-08-nota-rejeicao-detalhes-design.md`

## Global Constraints
- Não alterar `web/app/api/notas-fiscais/download/route.js` nem `notaTemDocumento`.
- Não esconder/agrupar tentativas rejeitadas.
- Textos em português; datas via `formatarDataHoraSaoPaulo` (`web/lib/nota-fiscal.js`).
- Testes/fixtures só com dados fictícios (repo público): nunca nome/CPF reais.
- Sem migration.

## Review Focus
- `erros` antigo sem `complemento`/`descricao_original`/`acao_sugerida` → campos faltantes omitidos, nada de "undefined" (teste na Task 1).
- `erros` null com `ultimo_erro` (ex.: "Verificado na SEFIN: a nota não foi emitida.") → um item só com o texto do `ultimo_erro` (teste na Task 1).
- `erros` com 2+ itens → todos aparecem, na ordem (teste na Task 1).
- Nota autorizada/cancelada pedida na rota de XML enviado → 404, nunca expõe pelo caminho novo (teste da função `podeBaixarXmlEnviado` na Task 1).
- `descricao_original` igual ao `complemento` ou um deles vazio → mensagem sem repetição nem separador sobrando (teste na Task 1).

---

### Task 1: Funções puras da rejeição

**Files:**
- Create: `web/lib/nota-rejeicao.js`
- Test: `web/lib/nota-rejeicao.test.mjs`

**Interfaces:**
- Produces:
  - `errosDaNota(nota: { erros?: Array|null, ultimo_erro?: string|null }) -> Array<{ codigo: string|null, titulo: string|null, explicacao: string|null, acaoSugerida: string|null, mensagemSefin: string|null }>` — de `nota.erros` (chaves `codigo`, `titulo`, `explicacao`, `acao_sugerida`, `descricao_original`, `complemento`); `codigo "?"` vira null; strings vazias viram null; `mensagemSefin` = `descricao_original` e `complemento` não vazios e distintos unidos por `" "`, ou null. Sem `erros` e com `ultimo_erro`: `[{ codigo:null, titulo:null, explicacao: ultimo_erro, acaoSugerida:null, mensagemSefin:null }]`. Nada: `[]`.
  - `podeBaixarXmlEnviado(nota: { status, xml_dps }) -> boolean` — true só para status `rejeitada` ou `pendente` com `xml_dps` não vazio.
  - `nomeArquivoXmlEnviado({ serie, numero }) -> string` — `DPS-<serie>-<numero>-enviada.xml`.

- [ ] **Step 1: Write the failing tests** (`node:test` + `node:assert/strict`, como `lib/nfse-documentos.test.mjs`)
  - `errosDaNota` com um erro completo (codigo "E1235", titulo, explicacao, acao_sugerida, descricao_original "Falha no esquema XML do DF-e.", complemento "The element 'infDPS' ... 'finNFSe' ...") → `mensagemSefin === "Falha no esquema XML do DF-e. The element 'infDPS' ... 'finNFSe' ..."`, `acaoSugerida` preenchida.
  - erro antigo só com `codigo`, `titulo`, `explicacao` → `acaoSugerida === null`, `mensagemSefin === null`.
  - `codigo: "?"` → `codigo === null`.
  - `descricao_original === complemento` → `mensagemSefin` igual a um deles; só `complemento` → só ele.
  - dois erros → length 2, ordem preservada.
  - `{ erros: null, ultimo_erro: "Verificado na SEFIN: a nota não foi emitida." }` → um item com `explicacao` igual a esse texto.
  - `{ erros: null, ultimo_erro: null }` → `[]`.
  - `podeBaixarXmlEnviado`: rejeitada+xml → true; pendente+xml → true; rejeitada sem xml → false; autorizada+xml → false; cancelada+xml → false.
  - `nomeArquivoXmlEnviado({ serie: "1", numero: 13 }) === "DPS-1-13-enviada.xml"`.

- [ ] **Step 2: Run** `cd web && node --test lib/nota-rejeicao.test.mjs` — Expected: FAIL (módulo inexistente).
- [ ] **Step 3: Implement** as três funções em `web/lib/nota-rejeicao.js` (ESM, sem dependências).
- [ ] **Step 4: Run** `node --test lib/nota-rejeicao.test.mjs` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(nfse): funções para detalhar a rejeição da nota`

### Task 2: Rota do XML enviado

**Files:**
- Create: `web/app/api/notas-fiscais/xml-enviado/route.js`

**Interfaces:**
- Consumes: `podeBaixarXmlEnviado`, `nomeArquivoXmlEnviado` (Task 1); `createClient` de `@/lib/supabase/server`; `contentDispositionAnexo` de `@/lib/nfse-documentos` se servir para o cabeçalho.
- Produces: `GET /api/notas-fiscais/xml-enviado?id=N`.

- [ ] **Step 1: Implement** `GET(request)`: id inteiro positivo senão 400; `auth.getUser()` senão 401; `select("id, status, serie, numero, xml_dps").eq("id", id).maybeSingle()` com o cliente do usuário (RLS); erro → 500 com `console.error`; `!podeBaixarXmlEnviado(nota)` → 404 "XML enviado não disponível para esta nota."; sucesso → 200, `Content-Type: application/xml; charset=utf-8`, `Content-Disposition: attachment` com `nomeArquivoXmlEnviado`, `Cache-Control: private, no-store`. Seguir o estilo de respostas de texto de `download/route.js` (const `TEXTO`, `resposta()`).
- [ ] **Step 2: Verify** `cd web && npx eslint app/api/notas-fiscais/xml-enviado/route.js` — Expected: sem erros.
- [ ] **Step 3: Commit** `feat(nfse): download do XML enviado de nota rejeitada`

### Task 3: Componente e as duas telas

**Files:**
- Create: `web/components/NotaRejeicaoDetalhe.js`
- Modify: `web/components/NotaCobrancaStatus.js:68` (troca a linha do `ultimo_erro` pelo componente; pendente mantém o aviso amarelo e ganha o componente)
- Modify: `web/app/(app)/(gestao)/notas-fiscais/page.js:116-124` (linha de status da rejeitada passa a usar o componente; pendente também)
- Modify: `web/lib/data/cobrancas.js:82-83` (`CAMPOS_NOTA` + `serie, erros`)
- Modify: `web/lib/data/notas-fiscais.js:63-85` (adicionar `tentativas` ao select e ao objeto devolvido)

**Interfaces:**
- Consumes: `errosDaNota` (Task 1), `formatarDataHoraSaoPaulo`, rota da Task 2.
- Produces: `<NotaRejeicaoDetalhe nota={{ id, status, erros, ultimo_erro, tentativas, created_at }} />` (server component, sem `"use client"`). A página Notas Fiscais mapeia seus campos camelCase para essas chaves.

- [ ] **Step 1: Implement** o componente:
  - Para cada item de `errosDaNota(nota)`: `titulo: explicacao` (ou só o que existir) em `text-red-600` quando rejeitada; linha `O que fazer: {acaoSugerida}` em `text-muted` se houver.
  - `<details>` com `<summary className="link cursor-pointer">Mais detalhes</summary>` contendo: `Código: X · Tentativa N · <data/hora SP>` (omitir partes ausentes), `Mensagem da SEFIN: …` por erro (em `break-words`, `text-xs`), e `<a className="link" href="/api/notas-fiscais/xml-enviado?id={id}">Baixar XML enviado</a>`.
  - Retorna null se status não for `rejeitada`/`pendente`. Para `pendente`, não repete o aviso amarelo (as telas já mostram); só mostra o `<details>` quando houver `erros` ou `ultimo_erro`.
- [ ] **Step 2: Wire** nas duas telas e ajuste os selects conforme Files.
- [ ] **Step 3: Verify** `cd web && npx eslint components/NotaRejeicaoDetalhe.js components/NotaCobrancaStatus.js "app/(app)/(gestao)/notas-fiscais/page.js" lib/data && node --test lib/*.test.mjs && npm run build` — Expected: lint limpo, todos os testes passam, build ok.
- [ ] **Step 4: Smoke visual** (build + preview standalone, receita da memória `psifacil_standalone_preview_testing`): logado como a conta de teste, inserir uma `NotaFiscal` rejeitada fictícia com `erros` de 1 item e `xml_dps` "<DPS/>", abrir `/notas-fiscais`, clicar "Mais detalhes", conferir os textos e que "Baixar XML enviado" devolve 200 com o XML; apagar a linha no fim. Se a conta de teste não tiver plano com documentos, registrar e pular para conferência em produção após o deploy.
- [ ] **Step 5: Commit** `feat(nfse): detalhes da rejeição nas telas de notas e cobrança`
