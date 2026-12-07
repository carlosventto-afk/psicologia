# Envio da cobrança por e-mail e atalho para o WhatsApp — Plano

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** enviar a mensagem de cobrança por e-mail (uma a uma ou em lote, com confirmação) e abrir a conversa do WhatsApp com a mensagem pronta, registrando cada envio.

**Architecture:** regras puras em `web/lib/cobranca-envio.js` (testadas sem rede), chamada ao provedor isolada em `web/lib/email/enviar-cobranca.js` (sem a fila `EmailFalhado`), uma ação de servidor que confere tudo e grava em `CobrancaEnvio`, e duas telas (cobrança e `/cobrancas/enviar`). O lote é um laço no cliente que chama a mesma ação, uma cobrança por vez.

**Tech Stack:** Next.js 16 (App Router, Server Actions), React 19, Supabase (RLS), Resend (HTTP), `node --test`, Playwright (smoke).

**Spec:** `docs/superpowers/specs/2026-12-07-cobranca-envio-design.md`

## Global Constraints

- Testes unitários: `node --test "lib/**/*.test.mjs"` dentro de `web/` (hoje 363 passam). Módulos de `lib/` só com imports relativos (sem `@/`), para rodar no Node puro.
- Antes de escrever código de Next, ler o guia em `web/node_modules/next/dist/docs/` (regra do `web/AGENTS.md`).
- Assunto: `Pagamento em aberto - <Nome>` (sem citar psicologia). Remetente: `"<Nome> via PsiAgente" <no-reply@psiagente.com.br>`. Resposta para: e-mail de atendimento do consultório do paciente, senão e-mail da conta.
- Texto: não vazio, no máximo 3000 caracteres. Trava de 60 segundos entre envios com sucesso da mesma cobrança. Sem reenvio automático e sem `EmailFalhado`. Repetir uma vez após 1 segundo se o provedor responder 429.
- Dados só fictícios em testes, fixtures e docs (repositório público). Smoke nunca chama o provedor real: usa um servidor falso em `RESEND_API_URL`.
- Preview do smoke: `SUPABASE_SERVICE_ROLE_KEY=invalida`, `HOSTNAME=localhost`. Scripts Node: `process.exitCode`, nunca `process.exit()`.
- A migration só é aplicada em produção com o OK do usuário. **Fora deste plano:** o conserto do remetente do e-mail da nota fiscal (`web/lib/email.js`); o usuário ainda não decidiu.

## Review Focus

- Pagador é outra pessoa sem e-mail, mas o paciente tem: não enviar ao paciente (privacidade). Teste em Task 1.
- Nome do profissional com aspas, `<`, vírgula ou quebra de linha: remetente saneado. Task 1.
- Texto com `<script>`/HTML: escapado no corpo. Task 1.
- Cobrança de outro dono, não aberta ou sem sessão ativa, ou enviada há menos de 60 s: recusada. Task 1 (`bloqueioDoEnvio`) e Task 8 (clique duplo).
- Provedor devolve 500, 429 ou cai a rede: vira "falhou" no registro, aparece o erro, nada é reenfileirado. Task 2 e Task 8.

---

### Task 1: Regras puras

**Files:**
- Create: `web/lib/whatsapp-link.js`, `web/lib/cobranca-envio.js`
- Test: `web/lib/cobranca-envio.test.mjs`

**Interfaces:**
- Produces (`whatsapp-link.js`, sem imports): `linkWhatsApp({ telefone, texto }): string | null` → `https://wa.me/<telefone>?text=<encodeURIComponent(texto)>`, `null` sem telefone.
- Produces (`cobranca-envio.js`, importa `./nota-fiscal.js` para `escaparHtml` e `normalizarTelefoneWhatsapp`, e `./whatsapp-link.js`):
  - `LIMITE_TEXTO = 3000`, `SEGUNDOS_ENTRE_ENVIOS = 60`
  - `emailValido(valor): boolean`
  - `destinatarioDaCobranca(cobranca): { email: string|null, motivo: "ok"|"sem_email"|"email_invalido" }` e `telefoneDeQuemPaga(cobranca): string|null` (normalizado). `cobranca`: `{ paciente: { id, email, telefone }, nomes_pacientes: string[], ResponsavelFinanceiro: { email, telefone, paciente_vinculado } }`. Regra: contato do responsável; senão o do paciente, só se `nomes_pacientes.length <= 1` e `Number(paciente_vinculado) === Number(paciente.id)`.
  - `mensagemSemDestinatario(motivo): string` ("Sem e-mail cadastrado." / "O e-mail cadastrado parece inválido.")
  - `validarTextoDoEnvio(texto): { ok: true, texto } | { ok: false, erro }` (apara, tira `\r`; erros "Escreva a mensagem antes de enviar." e "A mensagem passa de 3000 caracteres.")
  - `nomeParaRemetente(nome): string` (remove `"<>,;\` e controles, colapsa espaços, corta em 60)
  - `remetenteDaCobranca(nome)`, `assuntoDaCobranca(nome)`, `montarEmailDaCobranca({ texto, nomeProfissional }): { html, text }`
  - `bloqueioDoEnvio({ cobranca, usuarioId, envios, agora }): string | null` (mensagens: "Esta cobrança não é sua.", "Só cobranças em aberto podem ser enviadas.", "A cobrança não tem sessões ativas.", "Esta cobrança acabou de ser enviada. Aguarde um minuto para enviar de novo."); `envios`: `[{ situacao, created_at }]`.
  - `mensagemErroDoProvedor({ status }): string` (400/422: "O provedor recusou o endereço ou a mensagem."; 429: "Muitos envios seguidos. Tente de novo em instantes."; 401/403: "O envio de e-mail não está configurado."; outro ou `null`: "Não foi possível enviar agora. Tente de novo.")
  - `dataHoraBrasilia(iso): string` ("dd/mm/aaaa hh:mm" no fuso de Brasília)

- [ ] **Step 1: Escrever os testes que falham** — um `test(...)` por função, com estes valores exatos:
  - pagador com e-mail `resp@example.invalid` e paciente com `pac@example.invalid` → `{ email: "resp@example.invalid", motivo: "ok" }`;
  - responsável sem e-mail, paciente é o pagador (`paciente_vinculado === paciente.id`) com e-mail → usa o do paciente;
  - responsável sem e-mail, outra pessoa paga, paciente com e-mail → `{ email: null, motivo: "sem_email" }`; cobrança conjunta (2 nomes) idem;
  - `"sem arroba"` → `email_invalido`;
  - `nomeParaRemetente('Marina "Exemplo" <x>,\nSilva;')` → `"Marina Exemplo x Silva"`; `remetenteDaCobranca("Marina Exemplo")` → `'"Marina Exemplo via PsiAgente" <no-reply@psiagente.com.br>'`; nome vazio → `'"PsiAgente" <no-reply@psiagente.com.br>'`;
  - `assuntoDaCobranca("Marina Exemplo")` → `"Pagamento em aberto - Marina Exemplo"`; sem nome → `"Pagamento em aberto"`;
  - `montarEmailDaCobranca({ texto: "Olá <script>x</script>\n*Total: R$ 10,00*", nomeProfissional: "Marina Exemplo" })`: `html` contém `&lt;script&gt;`, não contém `<script>`, contém `<br>` e `<strong>Total: R$ 10,00</strong>`; `text` não contém `*` e termina com a linha do rodapé `Mensagem enviada por Marina Exemplo pelo PsiAgente. Para falar com o profissional, responda este e-mail.`;
  - texto vazio/só espaços e texto de 3001 caracteres → `ok: false` com as mensagens acima; 3000 → `ok: true`;
  - `bloqueioDoEnvio`: dono diferente, situação `recebida`, sem sessões, envio `enviado` 30 s antes de `agora` → as quatro mensagens; envio `falhou` 30 s antes e envio `enviado` 61 s antes → `null`;
  - `linkWhatsApp({ telefone: "5511999990000", texto: "Olá & tchau" })` → `https://wa.me/5511999990000?text=Ol%C3%A1%20%26%20tchau`; sem telefone → `null`;
  - `dataHoraBrasilia("2026-12-07T02:30:00Z")` → `"06/12/2026 23:30"`.
- [ ] **Step 2: Rodar e ver falhar** — `cd web && node --test lib/cobranca-envio.test.mjs` → FAIL (módulo inexistente).
- [ ] **Step 3: Implementar** os dois módulos com as assinaturas acima. Negrito do WhatsApp: `*x*` vira `<strong>x</strong>` só depois de escapar; `\n` vira `<br>`.
- [ ] **Step 4: Rodar** o arquivo (PASS) e a suíte inteira (`node --test "lib/**/*.test.mjs"`, tudo verde).
- [ ] **Step 5: Commit** — `feat(cobranca): regras puras do envio por e-mail e do link do WhatsApp`.

### Task 2: Chamada ao provedor

**Files:**
- Create: `web/lib/email/enviar-cobranca.js`
- Test: `web/lib/email/enviar-cobranca.test.mjs`

**Interfaces:**
- Produces: `enviarEmailCobranca({ from, to, replyTo, subject, html, text }, { fetchImpl, apiUrl, apiKey, esperar } = {}): Promise<{ ok: true, id: string|null } | { ok: false, status: number|null, erro: string }>`. Padrões: `fetch`, `process.env.RESEND_API_URL || "https://api.resend.com/emails"`, `process.env.RESEND_API_KEY`, espera por `setTimeout`.

- [ ] **Step 1: Testes que falham** (fetch falso): sucesso 200 com `{ id: "abc" }` → `{ ok: true, id: "abc" }`, e o corpo enviado tem `from`, `to: [to]`, `subject`, `html`, `text`, `reply_to` só quando informado, cabeçalho `Authorization: Bearer chave-falsa`; 429 depois 200 → `ok: true` com `esperar` chamado uma vez com 1000; 429 duas vezes → `{ ok: false, status: 429 }`; 500 → `{ ok: false, status: 500 }` sem nova tentativa; `fetch` que lança → `{ ok: false, status: null }`; sem chave → `{ ok: false, status: null }` e `fetch` não chamado; o `erro` nunca contém a chave.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.** Não importa `EmailFalhado` nem o cliente do Supabase; não faz `console.log` do corpo.
- [ ] **Step 4: Rodar** o arquivo e a suíte.
- [ ] **Step 5: Commit** — `feat(email): chamada ao provedor para a cobrança, sem fila de reenvio`.

### Task 3: Tabela de registro

**Files:**
- Create: `supabase/migrations/20261207000001_cobranca_envio.sql`

**Interfaces:**
- Produces: tabela `"CobrancaEnvio"` (`id`, `created_at`, `owner uuid default auth.uid()`, `cobranca bigint` → `"Cobranca"`, `canal text default 'email'` com check só `email`, `destinatario text not null`, `situacao text` check `enviado`/`falhou`, `erro text`); índice `(cobranca, created_at desc)`; RLS ligada; policy de leitura `owner = auth.uid() or public.is_admin()`; policy de inserção `owner = auth.uid()` e cobrança do próprio usuário (subselect em `"Cobranca"`); sem policies de update e delete. Comentário de abertura no estilo das migrations de cobrança.

- [ ] **Step 1: Escrever a migration.**
- [ ] **Step 2: Ensaiar** em transação desfeita contra produção: script temporário em `scripts/` (apagar depois) que abre transação, executa o arquivo, confere que a tabela, o índice e as três regras existem e dá `rollback`. Esperado: tudo confere e nada fica gravado (a tabela não existe depois).
- [ ] **Step 3: Commit** — `feat(db): registro dos envios de cobrança`. **Não aplicar em produção aqui:** pedir o OK do usuário antes do deploy (Task 8).

### Task 4: Dados

**Files:**
- Modify: `web/lib/data/cobrancas.js` (`buscarCobranca`, nova `listarEnviosDaCobranca`, nova `listarCobrancasParaEnvio`, extrair a leitura paginada e filtrada de `listarCobrancasParaRelatorio` para uma função interna usada pelas duas)
- Modify: `web/lib/cobranca-envio.js` (acrescentar `montarCobrancaParaEnvio`)
- Test: `web/lib/cobranca-envio.test.mjs`

**Interfaces:**
- Consumes: Task 1 (`destinatarioDaCobranca`, `telefoneDeQuemPaga`), `montarCobrancaDoRelatorio` de `web/lib/relatorio-cobrancas.js`.
- Produces:
  - `buscarCobranca(id)` passa a trazer `email, telefone` do responsável e `email, telefone, consultorio` do paciente, e, quando aberta, `profissional: { nome, emailResposta }` (nome e e-mail da conta; `emailResposta` = `Consultorio.email_atendimento` do paciente, senão o e-mail da conta).
  - `listarEnviosDaCobranca(cobrancaId): Promise<{ id, created_at, destinatario, situacao, erro }[]>` (mais recentes primeiro, até 20).
  - `montarCobrancaParaEnvio(linha, chavePix): cobranca` (pura): `montarCobrancaDoRelatorio` mais `paciente: { id, email, telefone }`, `ResponsavelFinanceiro` com `id`, e `envios: [{ situacao, created_at }]`.
  - `listarCobrancasParaEnvio({ pacienteId, periodo }): Promise<cobranca[]>` — mesmos filtros do relatório, com `CobrancaEnvio(situacao, created_at)` no select.

- [ ] **Step 1: Teste que falha** de `montarCobrancaParaEnvio` com uma linha fictícia: mantém `texto`-base de `textoDeCobranca`, traz `paciente.email`, `ResponsavelFinanceiro.id` e só as sessões ativas, e `envios` na ordem recebida.
- [ ] **Step 2: Rodar e ver falhar; Step 3: implementar** `montarCobrancaParaEnvio` e as funções de dados (a leitura dos dados não tem teste de unidade; é coberta pelo smoke da Task 8). Manter `listarCobrancasParaRelatorio` com o mesmo resultado (o smoke do relatório de 21 verificações continua verde).
- [ ] **Step 4: Suíte inteira verde.**
- [ ] **Step 5: Commit** — `feat(cobranca): dados para o envio por e-mail`.

### Task 5: Ação de servidor

**Files:**
- Modify: `web/lib/actions/cobrancas.js`

**Interfaces:**
- Consumes: Tasks 1, 2 e 4.
- Produces: `enviarCobrancaPorEmail(cobrancaId: number, texto?: string): Promise<{ ok: true, para: string } | { error: string }>`.

- [ ] **Step 1: Implementar** na ordem: usuário logado; `buscarCobranca`; `listarEnviosDaCobranca`; `bloqueioDoEnvio` (com `usuarioId` do login e `agora = new Date()`); `destinatarioDaCobranca` (erro com `mensagemSemDestinatario`); texto = `validarTextoDoEnvio(texto)` se vier, senão `textoDeCobranca(cobranca, { chavePix })`; `montarEmailDaCobranca`; `enviarEmailCobranca` com remetente, assunto e `replyTo` da Task 1/4; inserir em `CobrancaEnvio` (`enviado` ou `falhou` com o erro, cortado em 500 caracteres) com o cliente do usuário; `revalidatePath` de `/cobrancas/${id}` e `/cobrancas/enviar`; devolver `{ ok, para }` ou `{ error: mensagemErroDoProvedor(...) }`. Falha ao gravar o registro depois de enviar não derruba a resposta: loga e devolve `ok`.
- [ ] **Step 2: Verificar** `cd web && npx eslint lib/actions/cobrancas.js` sem erros novos e `npm run build` com saída 0.
- [ ] **Step 3: Commit** — `feat(cobranca): ação de envio por e-mail`.

### Task 6: Tela da cobrança

**Files:**
- Modify: `web/components/TextoCobrancaCopiar.js`, `web/app/(app)/(gestao)/cobrancas/[id]/page.js`

**Interfaces:**
- Consumes: Tasks 1, 4, 5.
- Produces: `TextoCobrancaCopiar` ganha as props `cobrancaId`, `para` (`string | null`), `semEmail` (`{ mensagem, href } | null`), `telefone` (`string | null`) e `enviar` (a ação). Mantém `data-texto-cobranca`.

- [ ] **Step 1: Implementar.** Linha "Para: <e-mail>" ou o aviso com link para cadastrar; botão **Enviar por e-mail** (envia o texto atual da caixa; desabilitado sem e-mail; mostra "Enviando..."); depois do sucesso, "Enviado para <e-mail>." e o botão passa a **Enviar de novo**; erro em vermelho; link **Abrir no WhatsApp** (`linkWhatsApp` com o texto atual, `target="_blank" rel="noopener noreferrer"`; some sem telefone). Na página: histórico "Envios" (data e hora em Brasília, destinatário, enviado/falhou com o erro) quando houver registros.
- [ ] **Step 2: Verificar** `npm run build` com saída 0.
- [ ] **Step 3: Commit** — `feat(cobranca): enviar por e-mail e abrir no WhatsApp na tela da cobrança`.

### Task 7: Tela de envio em lote

**Files:**
- Create: `web/app/(app)/(gestao)/cobrancas/enviar/page.js`, `web/components/EnviarCobrancasLote.js`
- Modify: `web/app/(app)/(gestao)/cobrancas/page.js` (botão **Enviar cobranças** ao lado de **Relatório em aberto**, com `mes` e `paciente`)

**Interfaces:**
- Consumes: Tasks 1, 4, 5.
- Produces: página que recebe `?mes=&paciente=` e entrega ao componente `linhas: { id, pacientes, valor, email, semEmail: { mensagem, href } | null, whatsapp: string | null, ultimoEnvioEm: string | null, texto }[]` e `enviar` (a ação).

- [ ] **Step 1: Implementar.** Cabeçalho com as contagens (prontas, sem e-mail, já enviadas); linhas com caixa de marcar (marcadas só as que têm e-mail e nunca foram enviadas com sucesso), nome, valor, e-mail ou "sem e-mail" com link (`/pacientes/<id>/editar` quando o paciente é o pagador, senão `/responsaveis-financeiros/<id>/editar`), "enviado em <data hora>", "ver mensagem" (`<details>`), link do WhatsApp. Botão **Enviar N e-mails** → confirmação na própria tela ("Enviar N e-mails agora?" com **Confirmar** e **Cancelar**) → laço sequencial chamando `enviar(id)` com "Enviando 12 de 66" e **Parar** → resumo (enviados, falhas com o erro por cobrança, **Tentar de novo as que falharam**). Sem cobranças: `empty-state` como o do relatório.
- [ ] **Step 2: Verificar** `npm run build` com saída 0.
- [ ] **Step 3: Commit** — `feat(cobranca): tela para enviar as cobranças em aberto por e-mail`.

### Task 8: Smoke, documentação e PR

**Files:**
- Create: `web/scripts/smoke-cobranca-envio.mjs`
- Modify: `docs/backlog.md`

- [ ] **Step 1: Escrever o smoke** no molde de `smoke-hoje-brasilia.mjs` (sobe o próprio servidor standalone, porta 3102, `RESEND_API_URL` apontando para um servidor falso local, `RESEND_API_KEY=chave-falsa`) e de `smoke-cobranca-relatorio.mjs` (conta e dados descartáveis, limpeza no fim, inclusive `CobrancaEnvio`). Verifica: remetente, `reply_to` (consultório e, sem consultório, conta), assunto, corpo com o texto editado, linha em `CobrancaEnvio` e histórico na tela; segundo clique em menos de 60 s recusado sem novo pedido ao servidor falso; pagador sem e-mail com paciente com e-mail: botão desabilitado e link de cadastro; falha 500 do servidor falso: registro `falhou`, erro na tela, nenhum reenvio; link do WhatsApp com o telefone e o texto atuais; lote: contagens, marcadas por padrão, envio, andamento, resumo, e na volta as enviadas desmarcadas; nenhum erro de JavaScript.
- [ ] **Step 2: Rodar** `npm run build`, copiar `public` e `.next/static` para o standalone e executar o smoke (21 do relatório continuam verdes). Esperado: todas as verificações passam.
- [ ] **Step 3: Varredura** das linhas adicionadas (IP, CPF, 11 dígitos, e-mails que não sejam `example.invalid`/`no-reply@psiagente.com.br`, CRP, nomes reais) e suíte de unidade verde.
- [ ] **Step 4: Atualizar** `docs/backlog.md` (nova linha para o item, "pronto para PR, não implantado") e commitar.
- [ ] **Step 5: Abrir o PR** só quando o usuário pedir. Antes do deploy: pedir o OK e aplicar a migration; depois do deploy, um envio real para `delivered@resend.dev` com conta descartável.

---

## Auto-revisão

- **Cobertura do desenho:** botão por cobrança (6), lote com confirmação (7), WhatsApp (1, 6, 7), registro (3, 5), remetente/assunto/texto (1), sem fila (2), trava de 60 s (1, 8), cadastro dos e-mails (7), defeito da nota (fora, decisão pendente).
- **Consistência de nomes:** `destinatarioDaCobranca`, `telefoneDeQuemPaga`, `bloqueioDoEnvio`, `montarCobrancaParaEnvio`, `enviarCobrancaPorEmail` e `enviarEmailCobranca` aparecem com as mesmas assinaturas nas tarefas que os produzem e consomem.
