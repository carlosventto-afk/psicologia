# Assinatura com cartão recorrente Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O profissional paga o plano do PsiAgente no cartão uma vez e o Asaas cobra sozinho todo mês; boleto/Pix segue como fatura mensal.

**Architecture:** Nova action cria um checkout hospedado recorrente do Asaas (`POST /v3/checkouts`, só cartão) para o cliente já cadastrado. O webhook existente passa a reconhecer o usuário também por `customer`/`checkout.id` na primeira cobrança, grava o `asaas_subscription_id` e daí em diante o fluxo atual (confirmado, atrasado, carência, job diário) vale sem mudança. A lógica de decisão do webhook sai da rota para um módulo puro testável.

**Tech Stack:** Next.js (Server Actions, route handlers), Supabase (service role), Asaas API v3, testes com `node --test` (`*.test.mjs`, como `web/lib/cobranca.test.mjs`).

**Spec:** `docs/superpowers/specs/2026-12-29-assinatura-cartao-recorrente-design.md`

## Global Constraints

- Nenhum dado de cartão passa pelo nosso servidor: só checkout hospedado do Asaas.
- Não enviar `customer` e `customerData` juntos no checkout.
- Só o webhook confirma pagamento; nunca confiar no `successUrl`.
- Colunas de cobrança de `Usuarios` só são escritas pelo service role (grants por coluna; não conceder UPDATE das colunas novas a `authenticated`).
- O fluxo boleto/Pix (`billingType: "UNDEFINED"`) não muda.
- Testes rodam com `node --test` dentro de `web/`. Nada de testes contra dev server.
- Dados de teste/fixtures fictícios (o repositório é público); nunca CPF, e-mail ou ids reais.
- Commits em conventional commits, um por tarefa.

## Review Focus

- Webhook de `PAYMENT_CONFIRMED` chega **antes** de `CHECKOUT_PAID`/`SUBSCRIPTION_CREATED`: o usuário ainda sem `asaas_subscription_id` deve ser achado por `customer` e ficar ativo.
- Evento duplicado (mesmo `id`) não pode duplicar efeito nem gravar assinatura errada.
- Checkout abandonado/expirado: limpa `asaas_checkout_id` e `plano_pretendido`, e o profissional consegue tentar de novo.
- Profissional com assinatura boleto abandonada (pendente no Asaas) clica em cartão: a assinatura antiga não pode continuar gerando faturas.
- Cartão recusado em ciclo futuro cai em `PAYMENT_OVERDUE` e na carência de 5 dias sem tratamento novo.

---

### Task 1: Verificação das dúvidas do Asaas (spike)

**Files:**
- Create: `web/scripts/spike-asaas-checkout.mjs`
- Modify: `docs/superpowers/specs/2026-12-29-assinatura-cartao-recorrente-design.md` (seção "A verificar" ganha as respostas)

**Interfaces:**
- Produces: respostas escritas no spec para (1) `imageBase64` obrigatório em `items`; (2) formato de `nextDueDate`; (3) `customer` aceito em `POST /v3/checkouts`; (4) qual evento/campo liga assinatura a cliente/checkout; (5) se `ASAAS_API_URL` aponta para sandbox. Tasks 2 a 5 dependem delas.

- [ ] **Step 1:** Confirmar com o dono se `ASAAS_API_URL` é sandbox (`https://api-sandbox.asaas.com/v3`) ou produção; em produção, só prosseguir com cliente descartável e checkout que expira sem ser pago (nada é cobrado).
- [ ] **Step 2:** Escrever `spike-asaas-checkout.mjs`: cria um cliente descartável, tenta `POST /checkouts` (cartão, recorrente, valor 5,00, `customer` informado, sem `imageBase64`), imprime status e corpo da resposta e tenta as variações (com `imageBase64`; `nextDueDate` só data vs. data e hora; `customerData` no lugar de `customer`); cancela o checkout (`POST /checkouts/{id}/cancel`) e apaga o cliente. Usar `main()` com `process.exitCode`, sem `process.exit()` (Node no Windows).
- [ ] **Step 3:** Rodar: `node web/scripts/spike-asaas-checkout.mjs`. Expected: saída mostra qual variação o Asaas aceita.
- [ ] **Step 4:** Se houver sandbox, pagar um checkout de teste com cartão de teste e registrar o payload real de `CHECKOUT_PAID`, `SUBSCRIPTION_CREATED` e `PAYMENT_CONFIRMED` (campos `customer`, `subscription`, `externalReference`) no spec. Sem sandbox, deixar registrado que a ligação será validada na Task 6 com a primeira cobrança real.
- [ ] **Step 5:** Commit: `git add web/scripts/spike-asaas-checkout.mjs docs/superpowers/specs/2026-12-29-assinatura-cartao-recorrente-design.md && git commit -m "docs(assinatura): resultado da verificação do checkout recorrente"`

### Task 2: Coluna nova e cliente do checkout

**Files:**
- Create: `supabase/migrations/20261229000002_assinatura_checkout_cartao.sql`
- Modify: `web/lib/asaas.js`
- Test: `web/lib/asaas.test.mjs`

**Interfaces:**
- Produces: colunas `Usuarios.asaas_checkout_id text` e `Usuarios.assinatura_forma_pagamento text check in ('CREDIT_CARD','BOLETO','PIX','UNDEFINED')`; função `criarCheckoutRecorrenteAsaas({ customerId, value, nomeItem, descricao, urlSucesso, urlCancelado, urlExpirado, referencia }) -> Promise<{ id, link }>` em `web/lib/asaas.js`; função `cancelarCheckoutAsaas(checkoutId) -> Promise<void>`.

- [ ] **Step 1: Escrever o teste** em `asaas.test.mjs`, trocando `globalThis.fetch` por stub: `criarCheckoutRecorrenteAsaas` envia `POST /checkouts` com `billingTypes: ["CREDIT_CARD"]`, `chargeTypes: ["RECURRENT"]`, `customer`, `subscription.cycle === "MONTHLY"`, `items[0].value === value` e **sem** `customerData`; e devolve `{ id, link }` da resposta. Aplicar o formato de `nextDueDate`/`imageBase64` que a Task 1 apurou. Segundo teste: `cancelarCheckoutAsaas` chama `POST /checkouts/{id}/cancel`.
- [ ] **Step 2:** Rodar `node --test web/lib/asaas.test.mjs`. Expected: FAIL (funções não existem).
- [ ] **Step 3:** Implementar as duas funções em `web/lib/asaas.js` reutilizando `asaasFetch`; `nomeItem` truncado em 30 caracteres, `descricao` em 150, `minutesToExpire: 60`.
- [ ] **Step 4:** Escrever a migration (padrão da `20260827000001`): `add column asaas_checkout_id text`, `add column assinatura_forma_pagamento text check (...)`. Não conceder UPDATE às colunas novas a `authenticated`.
- [ ] **Step 5:** Rodar o teste. Expected: PASS. Aplicar a migration no banco de produção seguindo o procedimento do projeto (memória: ensaio em bloco único) e conferir as colunas.
- [ ] **Step 6:** Commit: `feat(assinatura): checkout recorrente no cliente Asaas e colunas novas`

### Task 3: Decisão do webhook em módulo puro

**Files:**
- Create: `web/lib/assinatura-webhook.js`
- Test: `web/lib/assinatura-webhook.test.mjs`

**Interfaces:**
- Produces:
  - `chavesDeBusca(evento) -> { subscription: string|null, customer: string|null, checkout: string|null }` (de `evento.payment.subscription`, `evento.payment.customer`, `evento.checkout.id`).
  - `atualizacaoPorEvento(evento, usuario, agora = new Date()) -> object|null`: colunas de `Usuarios` a atualizar, ou `null` sem ação. `usuario` tem `plano_pago, plano_pretendido, plano_pretendido_a_partir_de, asaas_subscription_id`.
  - Regras: `PAYMENT_CONFIRMED`/`PAYMENT_RECEIVED` mantêm o comportamento atual da rota (pendência liberada, `assinatura_status: "ativa"`, limpa teste e vencimento) e **também** gravam `asaas_subscription_id = payment.subscription` quando o usuário ainda não tem, `asaas_checkout_id: null` e `assinatura_forma_pagamento = payment.billingType`; `PAYMENT_OVERDUE` mantém o atual; `CHECKOUT_EXPIRED`/`CHECKOUT_CANCELED` retornam `{ asaas_checkout_id: null, plano_pretendido: null, plano_pretendido_a_partir_de: null }` apenas se o usuário ainda não tem assinatura; `CHECKOUT_PAID`/`SUBSCRIPTION_CREATED` gravam `asaas_subscription_id` quando o payload o traz e o usuário não tem.

- [ ] **Step 1: Escrever os testes** (dados fictícios): confirmação de pagamento com `plano_pretendido: "gestao"` sem data devolve `plano: "gestao"`, `plano_pago: "gestao"`, `assinatura_status: "ativa"` e `asaas_subscription_id` do evento; confirmação sem pendência e com `plano_pago` só sincroniza `plano`; `PAYMENT_OVERDUE` devolve `assinatura_status: "inadimplente"` com `assinatura_vencida_em` igual a `agora.toISOString()`; `CHECKOUT_EXPIRED` com assinatura já existente devolve `null` (não derruba pendência de assinatura viva); `chavesDeBusca` extrai as três chaves e devolve `null` nas ausentes; evento desconhecido devolve `null`.
- [ ] **Step 2:** Rodar `node --test web/lib/assinatura-webhook.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Implementar movendo a lógica hoje inline em `web/app/api/asaas/webhook/route.js` (comportamento existente preservado byte a byte nas colunas já atualizadas).
- [ ] **Step 4:** Rodar o teste. Expected: PASS.
- [ ] **Step 5:** Commit: `refactor(assinatura): decisão do webhook em módulo testável`

### Task 4: Rota do webhook usa o módulo e acha o usuário pelas três chaves

**Files:**
- Modify: `web/app/api/asaas/webhook/route.js`
- Test: `web/lib/assinatura-webhook.test.mjs` (casos de busca)

**Interfaces:**
- Consumes: `chavesDeBusca`, `atualizacaoPorEvento` (Task 3); colunas da Task 2.
- Produces: função `localizarUsuario(admin, chaves) -> Promise<usuario|null>` em `web/lib/assinatura-webhook.js`: tenta `asaas_subscription_id`; senão `asaas_checkout_id`; senão `asaas_customer_id` **somente** entre usuários com `asaas_subscription_id` nulo e `asaas_checkout_id` não nulo.

- [ ] **Step 1: Teste** de `localizarUsuario` com `admin` falso (encadeamento `from().select().eq().maybeSingle()` stubado): ordem de tentativa respeitada; não busca por `customer` quando o usuário já tem assinatura (evita ligar a cobrança errada); devolve `null` quando nada casa.
- [ ] **Step 2:** Rodar o teste. Expected: FAIL.
- [ ] **Step 3:** Implementar `localizarUsuario` e ajustar a rota: usa `chavesDeBusca` + `localizarUsuario`, aplica `atualizacaoPorEvento`, mantém idempotência por `EventoAssinatura.asaas_event_id`, o e-mail "Contrato fechado" na ativação de plano pago, e a resposta 500 com marcação `processado_com_sucesso = false` em falha.
- [ ] **Step 4:** Rodar `node --test web/lib/` e `npm run lint` em `web/`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(assinatura): webhook liga a primeira cobrança do cartão ao profissional`

### Task 5: Action e tela com os dois meios de pagamento

**Files:**
- Modify: `web/lib/actions/assinatura.js`, `web/components/EscolherPlanoForm.js`, `web/app/(app)/assinatura/page.js`

**Interfaces:**
- Consumes: `criarCheckoutRecorrenteAsaas`, `cancelarAssinaturaAsaas`, `criarClienteAsaas`.
- Produces: `escolherPlanoCartao(planoAlvo, prevState, formData) -> { error } | redirect(link)` exportada de `assinatura.js`; `EscolherPlanoForm` aceita prop `rotulo` (default `"Escolher"`).

- [ ] **Step 1:** Implementar `escolherPlanoCartao`: mesmas validações de `escolherPlano` (CPF válido, não está no mesmo plano, sem assinatura viva; para quem já tem assinatura viva a troca de plano segue pelo botão existente). Se há `asaas_subscription_id` abandonado (sem `assinatura_status`), cancelar essa assinatura no Asaas em melhor esforço antes de seguir. Criar cliente se faltar, criar o checkout (URLs de retorno para `/assinatura`), gravar `asaas_checkout_id`, `plano_pretendido`, `plano_pretendido_a_partir_de = null`, `asaas_subscription_id = null`, e `redirect(link)`.
- [ ] **Step 2:** Em `page.js`, cada plano pago mostra dois formulários: "Cartão, cobrança automática" (`escolherPlanoCartao`) e "Boleto ou Pix, fatura todo mês" (`escolherPlano`, comportamento atual); plano Grátis e plano atual como hoje. Exibir "Pagamento: cartão, cobrança automática" ou "boleto/Pix" a partir de `assinatura_forma_pagamento` no plano atual.
- [ ] **Step 3:** `npm run lint` e `npm run build` em `web/`. Expected: sem erros.
- [ ] **Step 4:** Commit: `feat(assinatura): botão de cartão com cobrança automática em /assinatura`

### Task 6: Verificação ponta a ponta e registro

**Files:**
- Modify: `docs/backlog.md`
- Create: `web/scripts/smoke-assinatura-cartao.mjs`

- [ ] **Step 1:** Escrever o smoke com usuário descartável (service role): dispara contra o webhook local (build + preview, nunca dev server) a sequência sintética `PAYMENT_CONFIRMED` primeiro e `CHECKOUT_PAID` depois, e confere `plano`, `assinatura_status`, `asaas_subscription_id`, `assinatura_forma_pagamento`; repete o mesmo evento e confere que não duplica; roda `CHECKOUT_EXPIRED` e confere a limpeza. Apaga usuário e eventos ao final.
- [ ] **Step 2:** Rodar o smoke. Expected: todas as conferências passam.
- [ ] **Step 3:** Com o dono, fazer uma assinatura real (ou sandbox) no cartão e confirmar que o primeiro pagamento ativa o plano e que o Asaas gerou a próxima cobrança com cartão automático (`GET /subscriptions/{id}` mostra `billingType: CREDIT_CARD`).
- [ ] **Step 4:** Atualizar a linha do item 11 em `docs/backlog.md` descrevendo o cartão recorrente, o que foi verificado e o que não (ex.: cobrança do 2º mês só se vê no mês seguinte).
- [ ] **Step 5:** Commit: `docs(backlog): assinatura com cartão recorrente`
