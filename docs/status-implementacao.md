# Status da implementação

Última atualização: 2026-09-16.

## Pipeline diário de notícias CRP/CFP pro blog (2026-09-13)

Spec: `docs/superpowers/specs/2026-09-13-pipeline-noticias-crp-cfp-design.md`.
Plano: `docs/superpowers/plans/2026-09-13-pipeline-noticias-crp-cfp.md`.

Monitora diariamente CFP + CRP-SP/RJ/SC, mantém histórico em
`noticias_conselhos` (dedup por URL), e publica até 3 rascunhos/dia no
blog reescrevendo o conteúdo (citação da fonte + aviso de IA + CTA pro
PsiAgente + foto de capa via Pexels). Publica sempre como rascunho
(`publicado: false`) — aprovação manual em `/admin/artigos` por enquanto.

**Construído:**
- Tabela `public.noticias_conselhos` (migration
  `20260913000001_add_noticias_conselhos.sql`), aplicada em produção.
- Rota `GET/POST /api/noticias` (mesmo padrão/segredo de
  `/api/blog/artigos`), liberada em `PUBLIC_PATHS`, testada em produção.
- Routine na nuvem `trig_01UaT7JzVFXo2iiEJ2APZmAf` ("Notícias CRP/CFP —
  blog diário", antes "Daily blog post", baseada em YouTube — substituída)
  reconfigurada com o prompt completo do fluxo, mesmo horário (`0 9 * * *`
  UTC / 6h BRT), credenciais (`BLOG_API_SECRET`, `PEXELS_API_KEY`)
  embutidas diretamente no prompt (o campo `environment_variables` da API
  de routines não teve efeito observável — ver nota abaixo).

**Bloqueio encontrado e resolvido (2026-09-13/14):** o ambiente cloud
original (`PostBlog`) tinha rede "Trusted" (allowlist padrão), que
bloqueava `WebFetch`/`curl` pra qualquer domínio externo — inclusive
`psiagente.com.br` e `api.pexels.com`. Resolvido criando um ambiente
cloud dedicado ("fontes de dados do blog") com Network access = Custom e
os domínios necessários liberados (`psiagente.com.br`, `api.pexels.com`,
`site.cfp.org.br`, `crpsp.org`, `crprj.org.br`, `site.crpsc.org.br` +
variações `www.`), e apontando a routine pra esse ambiente.

**Confirmado funcionando em produção (2026-09-14):** a routine rodou
sozinha, publicou 3 rascunhos (`publicado:false`, todos com capa Pexels,
citação da fonte, aviso de IA e CTA), e registrou as 3 notícias como
usadas em `noticias_conselhos`. CRP-SP retornou 403 (Cloudflare do
próprio site deles, não é limitação nossa) — a rotina contornou usando
as outras 3 fontes nesse dia; fica como observação recorrente a
monitorar, não bloqueio.

## Pipeline diário de conteúdo teórico/técnico de psicologia pro blog (2026-09-16)

Spec: `docs/superpowers/specs/2026-09-15-pipeline-conteudo-teorico-psicologia-design.md`.
Plano: `docs/superpowers/plans/2026-09-15-pipeline-conteudo-teorico-psicologia.md`.

Complementa o pipeline de notícias: pesquisa diariamente 13 fontes do YouTube
(canais/vídeos sobre psicanálise, TCC e psicologia geral), publica 2 rascunhos/dia
no blog com conteúdo técnico mas acessível (reescrita educativa), cita o vídeo
original + criador + Pexels + disclaimer + responsabilidade (inédito neste
pipeline — cita criador pessoal ao contrário da news routine que cita instituições),
e publica como rascunho (`publicado: false`) — aprovação manual em `/admin/artigos`.
Junto, implementou sistema multi-tag de categorias (CRP/CFP, Normas, Psicologia,
Psicanálise, TCC, Gestão de Consultório) — as 6 sementes — compartilhado entre
os dois pipelines de conteúdo.

**Construído:**
- Tabela `public.videos_referencia_blog` (migration
  `20260915000001_add_videos_referencia_blog.sql`), ledger de dedup por
  YouTube (`url`), aplicada em produção — mesmo padrão da
  `noticias_conselhos` (coluna `usado_em_artigo_id` aponta pro artigo que
  consumiu a fonte, null enquanto não publicada).
- Tabelas `public.categorias` + `public.artigo_categorias` (migration
  `20260915000002_add_categorias.sql`), aplicadas em produção. `categorias`
  seeded com 6 linhas: `crp-cfp`, `normas`, `psicologia`, `psicanalise`,
  `tcc`, `gestao-de-consultorio`. `artigo_categorias` é join many-to-many
  (um artigo pode ter múltiplas categorias, categoria pode estar em múltiplos
  artigos).
- Rota `GET/POST /api/blog/videos-referencia` (dedup check + registro,
  mesmo padrão/segredo de `/api/blog/artigos` e `/api/noticias`), liberada
  em `PUBLIC_PATHS`, testada em produção.
- Rota `POST /api/blog/artigos` estendida: campo optional `categorias`
  (array de slugs, ex `["psicanalise", "tcc"]`) — omitido deixa links
  existentes intactos, presente substitui o set completo, slugs desconhecidos
  ignorados silenciosamente.
- Blog público (`web/app/blog/page.js`, `web/app/blog/[slug]/page.js`,
  `web/lib/data/artigos.js`, nova `web/lib/data/categorias.js`): pills de
  filtro por categoria no índice do blog (`/?categoria=slug`) e badges de
  categoria nos cards de artigo e na página de detalhe.
- Admin (`web/components/ArtigoForm.js`, `web/lib/actions/artigos.js`,
  ambas as telas de artigo do admin): checkboxes multi-select pra atribuir
  categorias ao criar/editar artigo.
- Routine na nuvem `trig_01WMGYPz1FQFCrtm7UV1LPCU` ("Psicologia técnica/teórica
  — blog diário") reconfigurada com o prompt completo do fluxo, horário
  `0 10 * * *` UTC / 7h BRT (independente da news routine, que roda às
  `0 9 * * *` / 6h BRT), credenciais (`BLOG_API_SECRET`, `PEXELS_API_KEY`)
  embutidas no prompt. Reutiliza o mesmo ambiente cloud dedicado da news
  routine ("fontes de dados do blog"), que ganhou `youtube.com` +
  `www.youtube.com` adicionados ao allowlist (além de `psiagente.com.br`,
  `api.pexels.com`, `site.cfp.org.br`, `crpsp.org`, `crprj.org.br`,
  `site.crpsc.org.br` + variações `www.` já existentes).

**Limitação conhecida (resilência, não bug):** das 13 fontes configuradas
no prompt (mix de vídeos diretos e canais), apenas os 2 que são URLs
diretas de vídeo (`/watch?v=...`) puderam ser resolvidos a um vídeo
específico — a routine descobriu de forma self-service que o endpoint
`oembed` do YouTube (`https://www.youtube.com/oembed?url=...&format=json`)
retorna título/autor de forma confiável pra URLs conhecidas. Os outros 11
(páginas de canal/handle como `/@handle/videos` ou `/channel/UC.../videos`)
não puderam ser resolvidos a um vídeo recente específico: as páginas
`/videos` só expõem uma footer renderizada via JS (sem lista de vídeos em
HTML estático), e a feed RSS de canal (`/feeds/videos.xml?channel_id=...`)
retornou 404/500 pra todos os `channel_id` testados. A resiliência
built-in do prompt funcionou corretamente — abandonou cada fonte falhando
sem bloquear a run — mas significa que, uma vez que os 2 vídeos de hoje
sejam excluídos pelo dedup, futuras runs provavelmente vai precisar cair
na fallback de escrita por tema (artigo sobre o que o canal é conhecido,
sem citação de vídeo específico) até que uma técnica melhor de descoberta
video-por-canal seja adicionada ao prompt (ex: ensinar a routine a tentar
oembed contra uploads de canal que conseguir descobrir de outra forma).
Marcado como item a monitorar: mesmo precedente da observação CRP-SP
bloqueada por Cloudflare no pipeline de notícias.

**Confirmado funcionando em produção (2026-09-16):** a routine rodou
manualmente (session `cse_01WJPdujC9LrAoyWnMVzqU9e`, ~4 min, 25 turns),
publicou exatamente 2 rascunhos (`publicado:false`, ambos com capa Pexels,
citação de vídeo + criador, disclaimer + nota de responsabilidade + CTA
PsiAgente, tudo na ordem correta no footer). Ambos os vídeos registrados
como usados em `videos_referencia_blog`. Ambos os artigos com 2 categorias
cada, corretas. Dedup verificado: as URLs dos 2 vídeos não aparecem
novamente em `videos_referencia_blog.url` após a run (dedup
functional).

## Próximos passos — conteúdo de blog (notícias + teórico/técnico)

Ambas as routines publicam como rascunho e aguardam aprovação manual em
`/admin/artigos` — nenhuma auto-publicação ainda. Candidato futuro:
auto-publicar depois de passar por uma gate mínima de validação (ex: checar
se `conteudo` não é vazio ou muito curto), mas decisão de design fica em
aberto.

## Início de operação via WhatsApp — Fase 2/n8n (2026-09-08)

Implementado o plano `docs/superpowers/plans/2026-09-08-inicio-operacao-whatsapp-fase2-n8n.md`
(spec `docs/superpowers/specs/2026-09-08-inicio-operacao-whatsapp-fase2-n8n-design.md`):
RPC nova `agent_avancar_onboarding` (fecha lacuna da Fase 1 — nada
avançava `onboarding_etapa`), workflow novo `WA - Onboarding` (2
gatilhos: conversa de cadastro + confirmação de link mágico), `WA -
Inbound Router` estendido (diferenciação "já tenho conta"/"conta nova"
por linguagem natural + janela de revalidação de 30 dias), `WA - Agent
Psicólogo` com 4 tools novas e onboarding guiado condicional no system
prompt (20 tools no total).

**Descoberta durante implementação**: Task 6 do plano (que estende o
Router) necessitava que o workflow `WA - Onboarding` já estivesse ativo
no n8n — n8n rejeita workflows que referenciam sub-workflows não
publicados — então `WA - Onboarding` foi ativado mais cedo na sequência
de build do que o script dedicado da Task 7 normalmente faria.

- **Env vars novas no EasyPanel do app** (serviço `psifacil_psifacil`,
  ainda não configuradas — pendente, manual): `N8N_ONBOARDING_SECRET`
  (gerado durante a Task 3 do plano) e `N8N_ONBOARDING_CONTINUE_URL`
  (impressa pela Task 7 do plano, formato
  `https://psifacil-n8n.lcuzxl.easypanel.host/webhook/wa-onboarding-confirmacao-...`).
  Sem elas, `continuarFluxoWhatsapp` (Fase 1) loga o erro e não quebra
  login normal, mas o clique do link mágico nunca acorda o
  `WA - Onboarding`.
- **`ultima_validacao_seguranca_em` nula é tratada como isenta** da
  janela de 30 dias — todo profissional já vinculado antes desta
  entrega não é afetado até a primeira validação real.
- **Bloqueadores conhecidos pro teste de ponta a ponta** (não é código
  quebrado, é estado de infra — ver seção "Início de operação via
  WhatsApp — backend" mais abaixo pro histórico completo):
  1. **Produção não tem o código da Fase 1 nem da Fase 2** — precisa de
     clique manual "Deploy" no EasyPanel.
  2. **SMTP do Supabase Auth instável** — `signInWithOtp` retornando
     500 na última checagem (2026-09-08), credenciais/config
     confirmadas corretas, causa raiz na plataforma Supabase.
  Os 4 workflows n8n estão construídos e ativados independente disso —
  só o teste real (criar conta → e-mail chega → clica → onboarding
  guiado) fica pendente até os dois itens acima resolverem.
- **Falta pra fechar a entrega**: configurar as 2 env vars acima no
  EasyPanel, pedir o deploy, confirmar SMTP, rodar o teste de ponta a
  ponta real com um número de WhatsApp de teste.

## Início de operação via WhatsApp — backend (2026-09-04)

Implementado o backend do plano `docs/superpowers/plans/2026-09-04-inicio-operacao-whatsapp-backend.md` (spec `docs/superpowers/specs/2026-09-04-inicio-operacao-via-whatsapp-design.md`): 6 colunas novas em `agent_sessions` para rastreamento de onboarding e segurança, 3 RPCs novas do agente (`agent_criar_consultorio`, `agent_criar_paciente`, `agent_criar_conta_bancaria`), rota `POST /api/agent/onboarding` com criação de conta via magic link + reenvio + revalidação, anti-abuso por tentativas, isenção de plano nas 3 tools novas enquanto onboarding não termina, retomada automática do fluxo ao confirmar o link mágico em `/auth/callback` e `/auth/confirm`.

- **Migrations:** 6 colunas novas em `agent_sessions` (20260904000001):
  - `ultima_interacao_em` (timestamp) — rastreia último contato com o WhatsApp
  - `ultima_validacao_seguranca_em` (timestamp) — última checagem de segurança
  - `onboarding_etapa` (enum: `null`/`'aguardando_confirmacao_email'`/`'consultorio'`/`'paciente'`/`'conta'`/`'concluido'`) — estado do fluxo
  - `link_confirmacao_pendente` (boolean) — sinaliza se há um magic link aguardando confirmação
  - `tentativas_cadastro` (integer) — contador de tentativas de criação de conta nesta sessão de WhatsApp
  - `tentativas_cadastro_desde` (timestamp) — janela de 24h pro limite de 3 tentativas (anti-abuso)

- **3 RPCs novas** (`service_role`-only, mesmo padrão das 16 existentes):
  - `agent_criar_consultorio(p_whatsapp_number, p_nome, p_telefone default null, p_email_atendimento default null, p_endereco default null)` — cria consultório do profissional durante onboarding; resolve o owner buscando `Usuarios` por `whatsapp_number` + `whatsapp_verified = true`, usando `contato`/`email` do próprio profissional como fallback de `telefone`/`email_atendimento` quando não informados
  - `agent_criar_paciente(p_whatsapp_number, p_nome, p_telefone default null, p_email default null, p_valor_sessao default null, p_consultorio_id default null)` — cria paciente sob um consultório validado (valida que `p_consultorio_id` pertence ao owner resolvido via `_agent_get_owner_uuid`; se omitido, usa o primeiro consultório do owner por `id`)
  - `agent_criar_conta_bancaria(p_whatsapp_number, p_nome, p_banco, p_agencia default null, p_numero default null, p_tipo default null)` — cria conta bancária pro profissional (inicia pagamentos da plataforma); **não existe campo `chave_pix`**; gera `codigo` sequencial (`C001`, `C002`, ...) derivado do maior sufixo numérico já usado entre códigos no formato `C0xx` do owner (não conta linhas — corrigido na revisão final pra não colidir depois de uma exclusão, migration `20260904000006`)

  **Descoberta arquitetural durante implementação:** `agent_criar_paciente` originalmente ia reusar um helper `_agent_resolve_consultorio`, mas esse helper (junto com `agent_listar_consultorios`, `agent_definir_consultorio_ativo`, e `agent_sessions.consultorio_ativo_id`) foi removido em migration anterior (`20260827000002_agent_rpc_remove_consultorio_scope.sql`, 2026-08-27) — o agente foi redesenhado pra escopagem pura por `owner`, nunca por consultório "ativo" (filtro do consultório sempre foi UX, nunca security boundary). `agent_criar_paciente` corrigida pra resolver consultório inline (valida um `p_consultorio_id` explícito contra o owner, ou padrão pro primeiro consultório do owner) em vez de depender do helper removido.

- **Rota nova `POST /api/agent/onboarding`** (`web/app/api/agent/onboarding/route.js`):
  - Reusa `AGENT_TOOL_SECRET` e header `x-agent-secret` (mesma direção n8n → Next.js de `/api/agent/call-tool`, sem segredo novo necessário)
  - Actions disponíveis:
    - `criar_conta`: cria conta do profissional com senha aleatória (nunca exposta) + envia magic link via `signInWithOtp` do Supabase Auth → e-mail
    - `reenviar_link`: reusa rate limiter de 24h, envia novo magic link pra conta existente
    - `revalidar`: hoje é idêntica a `reenviar_link` (mesma função `reenviarOuRevalidar`) — reenvia magic link pra conta já vinculada; **não** checa o estado do onboarding, apesar do nome sugerir isso

- **Descoberta de infrastructure durante implantação:** rota estava completamente unreachável no início — `web/lib/supabase/proxy.js` (`PUBLIC_PATHS` allowlist) redirecionava todo acesso não-listado pra `/login` antes do handler rodar. Descoberto tentando testar localmente. Corrigido adicionando `/api/agent/onboarding` ao allowlist, espelhando a entrada já existente de `/api/agent/call-tool` exatamente.

- **Anti-abuso (rate limiting):** máximo 3 tentativas de `criar_conta`, `reenviar_link` ou `revalidar` por número de WhatsApp por janela de 24h (`LIMITE_TENTATIVAS_CADASTRO`), mesmo contador/janela compartilhado pelas três ações. Contador reseta cada 24h a partir da `tentativas_cadastro_desde`.

- **Idempotência:** reenviar `criar_conta` pra número de WhatsApp que já tem conta não cria duplicata — devolve `WHATSAPP_JA_CADASTRADO` (novo código de erro), re-envia magic link pra conta existente, compartilha o mesmo rate limiter com `reenviar_link`. Caso análogo: e-mail já cadastrado em outro profissional → `EMAIL_JA_CADASTRADO` (planejado junto).

- **Isenção de plano durante onboarding:** as 3 tools novas (`agent_criar_consultorio`, `agent_criar_paciente`, `agent_criar_conta_bancaria`) estão isentas da checagem de plano em `/api/agent/call-tool` **enquanto** `agent_sessions.onboarding_etapa != 'concluido'`. Após onboarding terminar, exigem plano pago como as outras 16 tools — assim um signup `plano='gratis'` consegue completar onboarding, mas não usa agente gratuitamente dali em diante.

- **Callbacks de auth aprimorados:** `/auth/callback` e `/auth/confirm` agora chamam helper compartilhado novo (`web/lib/whatsapp-onboarding-callback.js`, função `continuarFluxoWhatsapp(userIdAuth)`):
  - Após session estabelecida, checa se existe `agent_sessions.link_confirmacao_pendente = true` pra este `user_id`
  - Se existe, notifica webhook future do n8n (env vars `N8N_ONBOARDING_SECRET`/`N8N_ONBOARDING_CONTINUE_URL` — ainda não configuradas em nenhum ambiente, intencional, pois workflow n8n que as consome é plano futuro)
  - Helper degrada gracefully se env vars ausentes — loga erro e retorna sem bloquear login (comportamento intencional, permite que login normal funcione mesmo com n8n offline)

- **Env vars novas**:
  - `N8N_ONBOARDING_SECRET` — (ainda não em nenhum ambiente) — autentica callback de retomada do onboarding pra n8n
  - `N8N_ONBOARDING_CONTINUE_URL` — (ainda não em nenhum ambiente) — URL do webhook do n8n pra retomada
  - Ambas degradam gracefully se ausentes (log, sem quebra de login)

- **Ainda não implantado em produção** — código commitado na `main`, porém aguardando workflow n8n (`WA - Onboarding` + extensões de `WA - Inbound Router`/`WA - Agent Psicólogo`) antes de fazer sentido. Nada em produção chama `/api/agent/onboarding` hoje.

- **⚠️ INFRA BLOCKER — Supabase Auth instável, CRÍTICO:**
  
  O serviço Auth deste projeto Supabase está com problema (confirmado 2026-09-04, ao testar `criar_conta`/`reenviar_link`/`revalidar`):
  
  1. **`signInWithOtp()` (magic link) retorna 500 — "Error sending magic link email"** de forma consistente: testado com e-mails totalmente novos, sem rate limit aparente. Toda chamada de `criar_conta`/`reenviar_link` vai devolver `ERRO_ENVIAR_LINK` até que SMTP da Auth seja corrigido no lado da Supabase (problema de infraestrutura, não do código aqui).
  
  2. **`admin.auth.admin.deleteUser()` também retorna 500 intermitentemente** — `AuthRetryableFetchError`. Encontrado ao limpar dados de teste; 4 usuários descartáveis não conseguiram ser deletados: `teste-onboarding-paciente@example.com` + 3 com sufixo numérico, todos criados 2026-09-04 — continuam em produção (inofensivos, zero dados de app `Usuarios`/business vinculados, só ficarão em `auth.users`).
  
  3. **`SUPABASE_ACCESS_TOKEN` (Management API) retornou 401 — expirado** — durante uso em teste. Conferir status do projeto antes de confiar em qualquer operação Admin.
  
  **Recomendação:** verificar console de status/suporte da Supabase antes de tentar rodar `/api/agent/onboarding` contra produção. Uma vez que Auth ficar estável, o backend todo funciona.

- **Falta pro encerramento desta entrega:** workflow n8n (`WA - Onboarding` + chamadas do n8n pra `/api/agent/onboarding` + extensões do `WA - Inbound Router`/`WA - Agent Psicólogo` pra chamar as 3 tools novas) — documentado como próximo passo em escopo, não implementado aqui (decomposição intencional, mesma convenção de sub-planos já usada no item 13 do backlog).



## Envio automático do Carnê-Leão (2026-08-13, item 9 do backlog)

Rota `POST /carne-leao-automatico` que o n8n chama periodicamente: pra cada
profissional com `carne_leao_frequencia` configurada (semanal/quinzenal/
mensal), gera o TXT do Carnê-Leão do período devido e devolve a lista
`enviar` (e-mail + arquivo em base64) pro n8n despachar por SMTP. Auditoria
de cada execução na tabela nova `EnvioAutomaticoCarneLeao` (service-role
only: sem grants pra anon/authenticated e com RLS sem policies, migration
`20260814000001_lockdown_envio_automatico_carne_leao.sql`).

- **Env var nova `CARNE_LEAO_CRON_SECRET`** — autentica a chamada do n8n pro
  app: a rota compara o header `x-cron-secret` com essa variável e devolve
  401 se não bater (é o único controle de acesso do endpoint, que não usa
  sessão de usuário). Precisa estar presente em **três lugares**, e só o
  primeiro é código:
  - `web/.env.local` — **já feito** (valor gerado na Task 6 desta branch);
  - **EasyPanel (produção)**, serviço do app Next.js — **pendente, manual**,
    mesmo procedimento já usado pra `SUPABASE_SERVICE_ROLE_KEY` (lida só em
    runtime, não entra no Dockerfile/build; exige restart do container);
  - **nó HTTP do workflow do n8n** — **pendente, manual**, como header
    `x-cron-secret` da requisição.

  Os três valores têm que ser idênticos; se o do n8n divergir do de
  produção, todo disparo vira 401 silencioso (nenhum e-mail sai e nada é
  registrado em `EnvioAutomaticoCarneLeao`, porque a rota rejeita antes de
  chegar no loop).
- **Horário do gatilho no n8n**: a rota calcula "hoje" em UTC (convenção do
  resto do app, ver `web/lib/periodo-agenda.js`), então o cron precisa
  disparar de manhã no horário de Brasília — nunca perto da meia-noite UTC
  (21h em Brasília), senão "hoje" pode virar o dia seguinte por engano perto
  de viradas de mês.

## Importação de pacientes via planilha + campo "Precisa de recibo" (2026-08-04)

Item 5 do backlog. Wizard em `/pacientes/importar`: upload `.xlsx`/`.csv`
→ escolher consultório → mapear colunas da planilha pros campos do
cadastro (com auto-detecção quando o cabeçalho bate) → prévia → confirmar.
Parsing 100% no navegador (SheetJS `xlsx`, instalado via CDN oficial da
SheetJS por causa de vulnerabilidades já corrigidas na versão travada no
registro npm). A Server Action `importarPacientes` valida e deduplica por
nome (contra pacientes já cadastrados e dentro da própria planilha),
pulando linhas sem nome ou duplicadas e deixando em branco campos de
data/valor em formato inválido — tudo reportado na tela de resultado.
`desfazerImportacao` apaga em lote os pacientes daquela leva específica,
se o profissional perceber algo errado depois de confirmar.

Junto, campo novo `Paciente.precisa_recibo` (nasce como `false` mesmo
pra pacientes já existentes, decisão explícita do usuário), editável no
cadastro manual e na planilha, que agora filtra `/recibos` — só sessões
de pacientes marcados como "Sim" aparecem como elegíveis.

## Diretório público: CTA de cadastro, termos de uso e divulgação (2026-08-04)

Extensão do item 2 (`busca.psifacil.com.br`, que já estava implementado
desde 2026-08-03/04 mas nunca tinha ganho uma seção aqui — corrigido
junto com esta entrega).

- **CTA "Cadastre-se grátis"** sempre visível no topo de `/busca`, link
  absoluto pra `https://psifacil.com.br/cadastro?origem=busca` (mesmo
  motivo do `comece.`: link relativo em subdomínio reescrito quebra).
  Quem se cadastra por esse caminho cai direto em `/diretorio` em vez do
  dashboard padrão (`cadastrar()` em `web/lib/actions/auth.js` lê o campo
  oculto `origem`).
- **Termos de Uso** (`/termos`, público, liberado em `PUBLIC_PATHS`):
  aceite obrigatório pra publicar, registrado com timestamp em
  `PerfilPublico.termos_aceitos_em` (sem versionamento — reforço futuro de
  consentimento seria por e-mail, não reabrindo esta coluna).
- **Barreira de qualidade**: `salvarPerfil` agora exige bio, foto e ao
  menos 1 especialidade pra `visivel_diretorio = true`, validado antes de
  qualquer escrita no banco — perfil incompleto continua podendo ser
  salvo como rascunho invisível.
- **Divulgação**: botão "Compartilhar meu perfil" em `/diretorio` (copia
  o link público pra área de transferência) e `openGraph.images` na
  página de perfil (`/busca/[slug]`) usando a foto do profissional.

## Landing page + autocadastro público (2026-08-04, item 4 + parte do item 3)

`comece.psifacil.com.br` — landing paga com CTA "Criar conta grátis", mesmo
padrão de subdomínio do `blog.` (rewrite no `web/proxy.js`, sem sitemap
dedicado pois é tráfego pago, não orgânico). Puxou junto a parte do item 3
que tinha ficado de fora: autocadastro público em `/cadastro`.

- **Migration nova**: `Usuarios` ganhou `aprovado boolean not null default
  true` (convite do admin e contas existentes continuam aprovadas
  automaticamente; só quem se cadastra sozinho entra como `false`) e `crp
  text` (coletado, sem verificação ainda).
- **`cadastrar()`** em `web/lib/actions/auth.js` usa `supabase.auth.signUp()`
  no client normal (nada de service-role, diferente do convite) — projeto
  tem `mailer_autoconfirm: true`, então a conta já sai confirmada e logada.
- **`aprovarProfissional()`** em `web/lib/actions/profissionais.js` também
  usa o client normal — a policy `usuarios_self` já é `for all` e já libera
  admin, não precisou de RLS nova.
- **Sem gate funcional por `aprovado`** nesta entrega — só um aviso no
  dashboard pro profissional pendente; nada é bloqueado (não existe item 2
  ainda pra esconder alguém pendente do diretório).
- **Testado de ponta a ponta com o chrome-devtools MCP**: cadastro real
  criado, logou automaticamente, aviso de pendência apareceu certo,
  confirmado no banco (`aprovado: false`, `role: psicologo`) e limpo depois.
  Landing conferida em desktop e mobile (390×844) — responsiva, sem
  problema de layout.
- **Sem prova social inventada** na landing (depoimento/nota/contagem de
  usuário) — nada disso existe de verdade ainda.
- Tracking (GA4/Google Ads) fica pronto mas inerte — `NEXT_PUBLIC_GA_MEASUREMENT_ID`/
  `NEXT_PUBLIC_GOOGLE_ADS_ID` não configurados ainda, banner de
  consentimento de cookies só aparece quando algum desses existir.
- **Falta**: DNS (`comece.psifacil.com.br` → `179.198.103.130`) e domínio no
  EasyPanel — mesmos 2 passos manuais já feitos pro blog, ainda não feitos
  pra esse subdomínio. Sem eles, só funciona local.

## Subdomínio do blog e queda do site — resolvido (2026-08-03)

`blog.psifacil.com.br` está no ar e confirmado de ponta a ponta (curl +
navegador via chrome-devtools MCP): site principal, subdomínio do blog,
redirect de `psifacil.com.br/blog`, `sitemap.xml` e `robots.txt` — todos
`200`/`308` conforme esperado. Registro do que aconteceu, pra não se repetir:

- **Nada tinha sido commitado até certo ponto desta sessão** — todo o
  trabalho (itens 3, 1, subdomínio, tooling) ficou só no working directory
  por um bom tempo, e só percebemos quando o subdomínio "não funcionava"
  mesmo com a infra certa (o `GIT_SHA` em produção continuava o mesmo de
  antes da sessão começar). Feitos 10 commits ao todo (ver `git log`) e
  `git push` em várias rodadas, conforme os problemas abaixo foram achados.
- **4 problemas encontrados e corrigidos, cada um exigindo um novo deploy**:
  1. EasyPanel com `PORT=80` em vez de `3000` — derrubou o site inteiro (502)
     até corrigir.
  2. Variável de ambiente digitada como `EXT_PUBLIC_BLOG_URL` (faltando o
     "N") — Next.js só expõe variável cujo nome comece exatamente com
     `NEXT_PUBLIC_`, ficou sendo ignorada até corrigir o nome.
  3. Registro DNS do `blog.psifacil.com.br` nunca tinha sido salvo de fato
     no Registro.br.
  4. `web/proxy.js` tinha dois bugs pequenos achados só testando em
     produção: o redirect do link antigo vazava a porta interna do
     container (`url.port = ""` resolveu), e o rewrite pro subdomínio
     prefixava `/sitemap.xml`/`/robots.txt` com `/blog` sem necessidade,
     dando 404 (esses dois arquivos só existem na raiz do app).
  5. **O mais sério**: depois de corrigir tudo isso, o site voltou a cair
     com 502 num deploy seguinte, sem nenhuma mudança óbvia de causa. Causa
     raiz real: o Docker define `HOSTNAME` automaticamente como o ID do
     container, e o `server.js` standalone do Next usa essa variável pra
     decidir em qual endereço escutar — como o container fica em mais de
     uma rede overlay, ele passava a escutar só numa delas (às vezes a que
     o Traefik usa, às vezes não, dependendo de qual IP calhava de ser
     atribuído no deploy). Corrigido de vez com `ENV HOSTNAME=0.0.0.0` no
     `web/Dockerfile` — confirmado via `netstat` dentro do container que
     agora escuta em todas as interfaces, então não deve voltar a acontecer
     em deploys futuros.
- O certificado SSL de `blog.psifacil.com.br` também não foi emitido
  automaticamente pelo Traefik/Let's Encrypt na primeira tentativa — resolvido
  removendo e adicionando o domínio de novo no EasyPanel (aparentemente
  Traefik só tenta emitir certificado novo em determinados gatilhos, não
  simplesmente por existir uma rota configurada).

## Pendências abertas

- **Item 3 (convite de profissionais)** e **item 1 (blog, CRUD admin)**:
  código pronto e validado por build/curl, mas **ainda não clicados de
  verdade no navegador**. Falta: enviar convite de teste em produção e
  conferir o e-mail; criar/editar um artigo pelo formulário de
  `/admin/artigos` (agora que o site está estável, dá pra fazer isso com o
  chrome-devtools MCP direto).
- **Item 5 novo no backlog**: importar pacientes via planilha Excel, com
  tela de mapeamento de colunas (`docs/backlog-novas-funcionalidades.md`).
- Depois dessas verificações, seguir pros itens 2 e 4 do backlog
  (`docs/backlog-novas-funcionalidades.md`, ainda não iniciados).

## Blog em subdomínio próprio: blog.psifacil.com.br (2026-08-03)

Blog migrado de `psifacil.com.br/blog` pra `blog.psifacil.com.br` — mesmo
app Next.js, roteamento inteiramente no `web/proxy.js` via header `Host`
(nenhum arquivo novo, nenhuma tela mudou de posição):

- Requisição em `blog.*` → `NextResponse.rewrite` (invisível pro navegador)
  pra dentro de `/blog/...`; **nunca chama `updateSession`** (o subdomínio é
  100% público, não precisa checar sessão do Supabase a cada pageview).
  Aceita tanto o caminho limpo (`/algum-artigo`) quanto o antigo
  (`/blog/algum-artigo`), então nada quebra por causa de link antigo.
- Requisição em `psifacil.com.br/blog*` (domínio principal) → redirect 308
  permanente pro mesmo caminho em `blog.psifacil.com.br`, sem o prefixo.
- Links internos do blog (`blog/layout.js`, `blog/page.js`) viraram
  "limpos" (sem `/blog`), e `blog/[slug]/page.js` ganhou
  `alternates.canonical`/`openGraph.url` — importante porque agora duas
  URLs (`/x` e `/blog/x`) respondem o mesmo conteúdo no mesmo host.
- `sitemap.js`/`robots.js` continuam sendo um arquivo só na raiz do app
  (confirmado no doc oficial do Next 16: não existe convenção de
  sitemap/robots aninhado por segmento de rota) — só trocaram
  `NEXT_PUBLIC_SITE_URL` por `NEXT_PUBLIC_BLOG_URL` e as URLs viraram
  limpas. Isso significa que `psifacil.com.br/sitemap.xml` também responde
  com o mesmo conteúdo do blog — inofensivo, só o de `blog.psifacil.com.br`
  vai ser submetido no Search Console.
- **Testado localmente** com `curl -H "Host: blog.localhost:3000" ...`
  (rewrite, redirect do domínio principal, sitemap, robots — todos ok).
  **Não testado em produção ainda** — faltam 3 passos manuais:
  1. DNS (Registro.br): registro A `blog.psifacil.com.br` → `179.198.103.130`
     (mesmo padrão de `psifacil.com.br`/`www`, não existe ainda).
  2. EasyPanel: adicionar `blog.psifacil.com.br` como domínio do mesmo
     serviço (aba Domains) — Traefik rotea e emite SSL sozinho.
  3. EasyPanel: build-arg `NEXT_PUBLIC_BLOG_URL=https://blog.psifacil.com.br`
     no mesmo lugar onde `NEXT_PUBLIC_SITE_URL` já está — dispara rebuild.

## Blog público (2026-08-03, item 1 do backlog)

Primeira área do app acessível sem login. Tabela nova `public.artigos`
(migration `20260803000001_add_artigos_blog.sql`, convenção snake_case já
usada nas tabelas do agente de WhatsApp, diferente do legado PascalCase),
RLS reaproveitando `public.is_admin()`: leitura liberada (inclusive pra
`anon`) quando `publicado = true`, escrita só admin.

- **Conteúdo em Markdown**, renderizado com a lib nova `marked` (zero
  dependências, dependência deliberada e pequena — alternativa seria HTML
  cru no textarea, mas piora a experiência de quem escreve).
- **Painel admin** (`/admin/artigos`) reaproveita o `/admin` do item 3 —
  `web/app/(app)/admin/layout.js` ganhou uma sub-nav (Profissionais/Blog).
- **Público**: `/blog` (lista) e `/blog/[slug]` (artigo), fora do
  `(app)`/`(auth)` — layout próprio sem nav interno. `web/lib/supabase/proxy.js`
  (`PUBLIC_PATHS`) liberou `/blog`, `/sitemap.xml` e `/robots.txt`.
- **SEO básico**: `web/app/sitemap.js` (lista artigos publicados,
  `revalidate = 3600` pra não depender de redeploy pra atualizar) e
  `web/app/robots.js` (libera só `/blog` pro crawler, bloqueia o resto do
  app — é um painel de gestão privado, não devia ser indexado).
- Sem upload de imagem nesta entrega — Markdown aceita `![alt](url)`
  hotlink; upload de verdade (Supabase Storage) fica pra depois se precisar.
- **Testado de ponta a ponta localmente** (`npm run dev` + `curl`, inserindo
  artigo de rascunho e um publicado direto no banco): rascunho não aparece
  em `/blog` nem no sitemap e dá 404 em `/blog/[slug]`; publicado aparece
  nos dois lugares e o Markdown renderiza corretamente (negrito, lista,
  link). Dados de teste removidos depois. **Não testado ainda passando
  pelo formulário de admin de verdade no navegador.**

### Rota de automação: `POST /api/blog/artigos` (2026-08-25)

Rota pra criação/atualização automática de artigos (futuramente usada por
fluxos de publicação automatizados): busca por `slug`, atualiza se existe
ou cria novo se não existe. A tabela `artigos` já tinha `resumo` e a
constraint `unique` em `slug` desde a migration original
(`20260803000001_add_artigos_blog.sql`) — a única migration nova desta
entrega é `20260825000001_add_imagem_capa_artigos.sql`, que adiciona só a
coluna `imagem_capa` e o bucket de Storage `artigos-imagens` (com as
policies de leitura/escrita).

- **Env var nova `BLOG_API_SECRET`** — autentica a chamada pra a rota:
  a rota compara o header `x-blog-secret` com essa variável e devolve
  401 se não bater (é o único controle de acesso do endpoint, que não usa
  sessão de usuário). Precisa estar presente em **dois lugares**:
  - `web/.env.local` — **pendente**, ainda não gerado/adicionado ao arquivo;
  - **EasyPanel (produção)**, serviço do app Next.js — **pendente, manual**,
    mesmo procedimento já usado pra `SUPABASE_SERVICE_ROLE_KEY` e
    `AGENT_TOOL_SECRET` (lida só em runtime, não entra no Dockerfile/build;
    exige restart do container).

  Os dois valores têm que ser idênticos; se divergirem, todo disparo vira
  401 silencioso — a rota rejeita antes de chegar no insert
  (mesmo formato de falha do padrão de segredo compartilhado já usado no
  projeto — ver `CARNE_LEAO_CRON_SECRET` e `AGENT_TOOL_SECRET` mais abaixo).

  **Este segredo precisa do mesmo cuidado que uma credencial de banco, não
  de uma API key de baixo risco:** a rota grava `conteudo` sem sanitização
  e a página do artigo renderiza esse Markdown com `marked` sem passar por
  nenhuma lib de sanitização de HTML embutido (comportamento pré-existente,
  fora do escopo desta entrega mudar). Ou seja, `BLOG_API_SECRET` vazado dá
  a quem o tiver uma capacidade de XSS persistente no domínio do blog, não
  só "postar artigo indesejado".

  **Divergência conhecida entre os dois caminhos de escrita:** o editor
  admin (`atualizarArtigo`, acima) zera `publicado_em` explicitamente ao
  despublicar um artigo; esta rota só toca `publicado_em` ao transicionar
  PARA publicado, nunca ao sair de publicado — despublicar via a rota
  deixa o `publicado_em` original intacto. Aceito como diferença conhecida
  por ora; unificar o comportamento das duas escritas é uma decisão de
  design maior, fora do escopo desta entrega.

  **Exemplo de uso com `curl`:**
  ```bash
  curl -X POST https://psiagente.com.br/api/blog/artigos \
    -H "x-blog-secret: <BLOG_API_SECRET>" \
    -H "Content-Type: application/json" \
    -d '{
      "titulo": "Ansiedade no trabalho",
      "slug": "ansiedade-trabalho",
      "conteudo": "# Ansiedade\n\nO texto do artigo em Markdown...",
      "resumo": "Dicas para lidar com ansiedade no ambiente corporativo",
      "autor": "Dra. Silva",
      "publicado": true,
      "imagem_capa_url": "https://exemplo.com/imagem.jpg"
    }'
  ```

  **Resposta na criação/atualização bem-sucedida:**
  ```json
  {
    "success": true,
    "data": {
      "id": "9d6b2a1c-c414-4fb2-9271-bc2c887a52d0",
      "titulo": "Ansiedade no trabalho",
      "slug": "ansiedade-trabalho",
      ...
    },
    "acao": "criado"
  }
  ```
  (ou `"acao": "atualizado"` se o artigo já existia).

## Painel admin — convidar profissionais (2026-08-03, item 3 do backlog, parte 1)

A pedido do usuário, primeira entrega de `docs/backlog-novas-funcionalidades.md`
item 3 — só o fluxo de **convite** (autocadastro público fica pra depois), pra
já poder trazer profissionais de verdade pra testar o sistema.

- **`Usuarios.role`/`public.is_admin()`** já existiam no banco (migration
  `20260727000003_enable_rls_policies.sql`) sem nenhum código de app usando —
  agora usados de verdade. `role = 'admin'` setado manualmente na única linha
  existente (`id = 1`, e-mail não estava preenchido nessa linha — dado legado).
- **Novo client service-role** (`web/lib/supabase/admin.js`) — só ele chama
  `auth.admin.inviteUserByEmail`. Env var nova `SUPABASE_SERVICE_ROLE_KEY` em
  `web/.env.local` (chave `sb_secret_...`, par da `sb_publishable_...` já
  usada) — **já adicionada também no EasyPanel (produção)**, serviço do app
  Next.js, confirmado pelo usuário (não entra no Dockerfile/build, é lida só
  em runtime; site respondeu HTTP 200 depois do restart do container).
- **Ponto de segurança:** diferente do resto do app (que confia 100% em RLS),
  a action `convidarProfissional` (`web/lib/actions/profissionais.js`) precisa
  checar `role === 'admin'` explicitamente antes de qualquer coisa, porque o
  client service-role que ela usa ignora RLS por completo.
- **Fluxo do convidado reaproveitado 100%** do que já existia: o e-mail de
  convite do Supabase leva pro mesmo `/auth/callback` → `/redefinir-senha` já
  usado por recuperação de senha — nenhuma tela nova precisou ser criada pro
  profissional convidado.
- Novo: `web/app/(app)/admin/{layout.js,profissionais/page.js,profissionais/novo/page.js}`,
  `web/lib/data/profissionais.js`, `web/components/ConvidarProfissionalForm.js`.
  Link "Administração" no nav (`web/app/(app)/layout.js`) só aparece pra quem
  tem `role = 'admin'`.
- **SMTP próprio configurado** — usuário criou conta no Resend, verificou o
  domínio `psifacil.com.br` e gerou uma API key; apliquei a config no
  Supabase Auth via Management API (`PATCH /v1/projects/rohulajgyxdangxfurha/config/auth`):
  `smtp_host=smtp.resend.com`, `smtp_port=465`, `smtp_user=resend`,
  `smtp_sender_name=PsiFácil`, `smtp_admin_email=no-reply@psifacil.com.br`.
  Também subi `rate_limit_email_sent` de 2 (limite do mailer de teste) pra
  30/hora — sem isso o limite continuaria valendo mesmo com SMTP próprio.
  **Ainda não confirmado**: se o domínio já apareceu "Verified" no Resend no
  momento em que isso for testado de verdade (a config foi aplicada antes de
  confirmar o status de verificação).
- **Validado só por `npm run build`** — ainda não testado enviando um convite
  de verdade e completando o fluxo no navegador (ver seção "Estado da sessão"
  no topo deste arquivo pro que falta e por quê).

## PsiFácil em produção (2026-07-29/30)

App publicado: VPS Hostinger (179.198.103.130) via EasyPanel (Docker + Traefik,
SSL automático), domínio `psifacil.com.br` (DNS apontado pro Registro.br),
código em `github.com/carlosventto-afk/psicologia` (privado). Deploy via
Dockerfile (`web/Dockerfile`, `output: "standalone"` no `next.config.mjs`),
build context na raiz do repo (não em `web/` — detalhe importante pro
EasyPanel, ver campo "Arquivo" = `web/Dockerfile` na config do serviço).
Supabase Auth `SITE_URL`/`URI_ALLOW_LIST` atualizados pro domínio novo.

## Agente de WhatsApp — Fase A em andamento (2026-07-30)

Retomado o plano do agente de WhatsApp (arquitetura completa em
`C:\Users\Administrador\.claude\plans\preciso-criar-um-ecossistema-tidy-bachman.md`):
secretário do psicólogo (todos os campos do sistema + resumo diário
proativo) + canal opcional do paciente (consulta + solicitação de
reagendamento/cancelamento, sujeita a aprovação do psicólogo). n8n será
self-hosted via EasyPanel no mesmo VPS (não Railway).

**Mudança de canal em relação ao plano original**: em vez da WhatsApp Cloud
API oficial (Meta), o usuário optou por **Evolution API self-hosted** no
mesmo VPS/EasyPanel — decisão tomada cientemente do risco de banimento do
número (violação dos Termos de Serviço do WhatsApp), documentado no plano.

**Concluído nesta entrega (parte da Fase A — fecha o loop de vinculação):**
- Migration `20260730000001_whatsapp_agent_onboarding.sql` — RPCs
  `gerar_codigo_verificacao_whatsapp` (authenticated, chamada pelo Next.js)
  e `validar_codigo_whatsapp` (service_role, futura chamada pelo n8n).
- Tela `/configuracoes/whatsapp` (`VincularWhatsappForm.js`) — psicólogo
  gera um código de 6 dígitos válido por 10 minutos pra vincular o número.
- Serviço **Evolution API** (`evoapicloud/evolution-api:v2.3.7`) publicado
  no EasyPanel (projeto `psifacil`), com Postgres e Redis próprios,
  domínio automático `psifacil-evolution-api.lcuzxl.easypanel.host`.
  Instância `psifacil` criada e pareada com sucesso com um número dedicado
  (não é o WhatsApp pessoal do usuário — decisão deliberada pra não
  arriscar o acesso pessoal a cada tentativa de pareamento).
- **Incidente registrado durante o pareamento**: a primeira tentativa
  conectou, sincronizou contatos/conversas, passou por um `stream:error
  code 515` (normal no protocolo) e então caiu com `403 Forbidden
  ("Connection Failure")` na reconexão, ficando desconectada por ~20min
  sem se recuperar sozinha. É exatamente o tipo de sinal de bloqueio já
  documentado como risco aceito no plano — possivelmente relacionado ao IP
  de datacenter do VPS. Mitigação aplicada: apagar a instância
  (`/instance/delete`), recriar do zero, e parear de novo com cuidado pra
  não gerar múltiplos QR codes em sequência (evitar de novo o rate
  limit/suspeita) — a segunda tentativa conectou com sucesso (`status:
  open`, sem erro de desconexão). Se o número cair de novo no futuro, essa
  mesma sequência (delete → create → connect coordenado) é o primeiro
  passo de recuperação; se voltar a falhar repetidamente, considerar a
  mitigação de proxy residencial (`PROXY_HOST`/`PROXY_PORT` já suportados
  pela imagem) ou reavaliar a decisão de canal (ver seção de riscos do
  plano).

**Ainda faltando pra Fase A estar completa:** n8n publicado no EasyPanel,
workflow `WA - Inbound Router` + `WA - Agent Psicólogo` (com as 11 tools
já existentes), transcrição de áudio (Whisper), wrapper de log em
`agent_audit_log`. Os 3 textos de mensagem já redigidos
(`docs/whatsapp-message-templates.md`) não precisam mais de aprovação de
template — com Evolution API viram apenas texto livre.

### 5 tools novas + correções da revisão final (2026-08-17)

Implementado o design de `docs/superpowers/specs/2026-08-17-agente-whatsapp-profissional-design.md`
(item 13 do backlog): 5 tools novas —
`agent_reagendar_sessao`, `agent_excluir_sessao`, `agent_excluir_pagamento`,
`agent_registrar_lancamento_despesa`, `agent_registrar_anamnese` — mais a
tabela `SessaoReagendamento`, elevando o total de 11 pra **16 tools**.
Migrations `20260817000001` a `20260817000010`: as primeiras seis
(`...001` a `...006`) implementam schema + as 5 funções; `...007` a
`...010` são a rodada de correções da revisão final do branch —
`agent_registrar_anamnese` ganhou guarda contra linha fantasma (chamada
vazia num paciente sem anamnese não cria mais registro), trim/normalização
de string vazia pra `null` nos 11 campos, e validação de `p_campos`
malformado; `agent_excluir_pagamento` passou a capturar violação de FK
vinda de `NotaFiscal` (item 7/NFS-e) como `PAGAMENTO_TEM_NOTA_FISCAL` em
vez de erro cru; `agent_reagendar_sessao` corrigiu o guard de
`"Realizado"` pra tratar `NULL` como reagendável (dado legado) e passou a
bucketizar o contador mensal em horário de Brasília em vez de UTC, além de
ganhar índice em `SessaoReagendamento.sessao`. Também removidos 9 registros
de teste deixados em produção por verificações anteriores (3 `Paciente` +
3 `Sessao` + `SessaoReagendamento` em cascata, todos com `owner`/`consultorio`
nulos, portanto inertes mas não deveriam existir).

### Rota `/api/agent/call-tool` + correções da revisão final (2026-08-19)

Migration aplicada no banco real: correção em `_agent_resolve_consultorio`
mais a RPC nova `agent_definir_consultorio_ativo`. A rota Next.js
`POST /api/agent/call-tool` (o proxy que o futuro workflow do n8n vai
chamar pra executar as 18 tools do agente) está **commitada na `main` mas
ainda não implantada** — o deploy deste projeto é por clique manual no
EasyPanel, e ainda não houve esse clique pra esta branch. Ou seja: agora
mesmo, mesmo com a env var abaixo ausente em produção, nada quebra, porque
nada chama essa rota ainda.

- **Env var nova `AGENT_TOOL_SECRET`** — autentica a chamada do n8n pro
  app: a rota compara o header `x-agent-secret` com essa variável e devolve
  401 se não bater (é o único controle de acesso do endpoint, que não usa
  sessão de usuário). Precisa estar presente em **dois lugares**:
  - **EasyPanel (produção)**, serviço do app Next.js — a ser configurada
    quando o app for implantado;
  - **nó HTTP Request Tool do workflow do n8n** (ainda não construído —
    parte da "metade 2b" do plano do agente), como header `x-agent-secret`
    da requisição.

  Os dois valores têm que ser idênticos; se divergirem, todo disparo vira
  401 silencioso — e, nesse caso, nem chega a gravar linha em
  `agent_audit_log`, porque a rota rejeita antes de chegar no insert
  (mesmo formato de falha já documentado acima pra
  `CARNE_LEAO_CRON_SECRET`).

### Workflows n8n construídos e ativados + bug crítico achado na verificação (2026-08-20)

Implementado o plano `docs/superpowers/plans/2026-08-19-agente-whatsapp-n8n-workflow.md`
(Tasks 1-6, item 13 do backlog, "metade 2b"): os 3 workflows n8n existem e
estão **ativos em produção**, com o webhook da Evolution API configurado —
mas a verificação de fechamento (Task 6) achou um bug que deixa o pipeline
inteiro fora do ar mesmo assim. Registrado aqui pra quem for corrigir.
**Atualização:** os 2 problemas descritos abaixo (Postgres IPv6-only e
`allowedHttpRequestDomains: "none"`) foram corrigidos logo em seguida
(commit `204d1c0`), e uma segunda rodada — a revisão final de todo o branch
— achou mais 5 Criticals e 6 Importants (alguns coexistindo com esses 2
primeiros bugs, mascarados por eles). Ver a seção "Revisão final do branch"
mais abaixo pro estado real e definitivo depois de tudo corrigido.

**Os 3 workflows** (n8n rodando em `psifacil-n8n.lcuzxl.easypanel.host`,
ids em `scripts/n8n-agente-whatsapp/ids.json`):
- **`WA - Enviar Mensagem`** (`zzOUzuQ8kbEtkMyy`) — sub-workflow reutilizável,
  trigger `Execute Workflow Trigger`, recebe `{whatsapp_number, mensagem}` e
  manda via `POST /message/sendText/psifacil` na Evolution API.
- **`WA - Agent Psicólogo`** (`2DCUpWdgU1A2PyFv`) — sub-workflow com o
  agente LangChain (Gemini 3.5 Flash-Lite + memória Postgres + as 18 tools
  como nós `toolHttpRequest`, cada um chamando `POST /api/agent/call-tool`
  com o `tool_name` fixo daquele nó), recebe `{whatsapp_number,
  mensagem_texto, usuario_nome}` e devolve `{output}`.
- **`WA - Inbound Router`** (`5muCm5Q2UYo2jWWe`) — recebe o webhook da
  Evolution API (path aleatório desde a revisão final, autenticado por
  header — ver abaixo), normaliza o payload, filtra
  mensagem própria (`fromMe`)/não-texto, busca se o número já está
  vinculado a um `Usuarios.whatsapp_number`, e roteia entre chamar o Agent
  Psicólogo (número vinculado) ou o fluxo de vinculação por código de 6
  dígitos (número novo) — chamando `WA - Enviar Mensagem` pra cada resposta.

**As 5 credenciais** (originalmente 4; uma 5ª somada na revisão final —
ver abaixo) criadas por `scripts/n8n-agente-whatsapp/01-criar-credenciais.mjs`
(ids também em `ids.json`): `postgres` (pooler do Supabase, não conexão
direta — ver revisão final abaixo — usada pelas queries do Router e pela
memória do Agent), `gemini` (`googlePalmApi`, usada pelo nó LLM),
`proxySecret` (header `x-agent-secret`, usado pelos 18 nós de tool +
qualquer chamada à rota `/api/agent/call-tool`), `evolutionApiKey` (header
`apikey`, usado pelo nó que manda a mensagem), `webhookSecret` (header
`x-webhook-secret`, usado só pelo nó Webhook do Router — autentica a
entrada, não é usada em nenhum nó de saída).

**Acoplamento importante do `webhookSecret`:** `01-criar-credenciais.mjs`
(cria/atualiza a credencial no n8n) e `05-configurar-webhook-e-ativar.mjs`
(manda o mesmo valor pro `headers` do webhook da Evolution API) precisam
rodar com a **mesma** env var `WEBHOOK_SHARED_SECRET` na mesma sessão.
Rodar só `01` de novo com um valor novo rotaciona o segredo do lado do n8n
silenciosamente enquanto a Evolution API continua mandando o valor antigo —
toda mensagem passa a tomar `403` do n8n antes de qualquer nó rodar, sem
nenhuma execução na lista pra explicar o motivo.

**Webhook da Evolution API** (`scripts/n8n-agente-whatsapp/05-configurar-webhook-e-ativar.mjs`):
instância `psifacil` configurada via `POST /webhook/set/psifacil` pra
mandar `MESSAGES_UPSERT` (`byEvents: false` — o valor efetivo sempre foi
`false`, mesmo quando o código antigo mandava `webhookByEvents: true`: o
DTO da Evolution API usa o nome de campo `byEvents`, então esse campo era
silenciosamente ignorado; comportamento correto confirmado pelo revisor do
Task 5, campo corrigido na revisão final abaixo) pro Router — ordem de
ativação importa (sub-workflows antes do Router, senão o webhook de
produção do Router ainda não existe pra apontar).

**Risco já documentado, reforçado aqui:** o canal inteiro depende de uma
única instância Evolution API self-hosted pareada com um número dedicado.
Se essa instância cair/desconectar (`connectionStatus: close`), **todo
profissional perde o agente ao mesmo tempo** — não é um agente por
profissional, é um canal único compartilhado. Ver incidente já registrado
na seção "Agente de WhatsApp — Fase A em andamento" (2026-07-30) pro
procedimento de recuperação (delete → create → connect coordenado).

**Bug crítico achado no teste sintético (Task 6, Step 1):** um `curl`
simulando um payload de vinculação por código direto no webhook de
produção do Router (`POST /webhook/wa-inbound`) mostrou que o nó
"Normalizar Payload" extrai o payload da Evolution API corretamente —
`numero_normalizado: "5511900000000"`, `texto: "123456"`, `fromMe: false`,
`isText: true` — mas a execução termina em `status: error` por dois
problemas de configuração, não de lógica do workflow:

1. **`Buscar Usuario Vinculado` (nó Postgres) falha com `connect ENETUNREACH
   2600:...`**: a credencial `postgres` aponta pro host de conexão direta
   do Supabase (`db.rohulajgyxdangxfurha.supabase.co`), que é **IPv6-only**
   — o container do n8n no EasyPanel não tem rota IPv6 de saída. **Corrigido**
   (commit `204d1c0`, mesmo dia): credencial trocada pro host do connection
   pooler do Supabase (Supavisor, IPv4).
2. **`Enviar via Evolution API` (dentro de `WA - Enviar Mensagem`) falha com
   `"This credential is configured to prevent use within an HTTP Request
   node"`**: as credenciais `evolutionApiKey` e `proxySecret` foram criadas
   em `01-criar-credenciais.mjs` com `allowedHttpRequestDomains: "none"` — é
   um campo de segurança do n8n que bloqueia por padrão o uso de credenciais
   genéricas (`httpHeaderAuth`) dentro de nós HTTP Request/Tool HTTP
   Request. Como **todos os 18 nós de tool do Agent Psicólogo** e **o único
   nó que manda mensagem** usam essas duas credenciais, isso bloqueava o
   pipeline inteiro. **Corrigido** (commit `204d1c0`, mesmo dia): trocado
   pra `"domains"` com a lista escopada ao único host que cada credencial
   de fato chama (não `"all"` — permissivo demais pra uma credencial que só
   precisa falar com um host).

Essas duas correções eram reais, mas — como a revisão final do branch viria
a achar quatro dias depois — coexistiam com outros bugs independentes que
só se tornaram visíveis depois de corrigidos estes dois (ex.: o Critical #1
abaixo só apareceu como "Bad request" genérico da Evolution API até o
credential de rede/permissão parar de mascará-lo). Ver a seção seguinte.

### Revisão final do branch: 5 Criticals + 5 Importants corrigidos (2026-08-24)

Uma revisão de todo o branch (não mais task-a-task) achou 5 bugs Critical
(2 com impacto de segurança/exposição de dado) e 6 Important que nenhuma
revisão anterior, escopada a uma task por vez, conseguiria ter visto
isoladamente. **5 dos 6 Important foram corrigidos** (I1-I5, listados
abaixo) — o 6º (I6) foi deliberadamente deixado de fora deste fix wave, ver
nota ao final desta seção. Todos os 5 Critical + 5 Important corrigidos
foram verificados contra produção nesta rodada
(`.superpowers/sdd/2026-08-19-agente-whatsapp-n8n-workflow/final-review-findings.md`
e `final-review-fix-report.md` têm o detalhamento completo):

- **`noEnviarMensagem()` mandava mensagem sem destinatário em 3 dos 4 usos**
  (`04-workflow-inbound-router.mjs`) — o helper compartilhado referenciava
  `$json.numero_normalizado`, que só existe no contexto de "Normalizar
  Payload"; nos outros 3 call sites (depois de nós Postgres) `$json` é a
  saída DAQUELE nó, sem esse campo — a Evolution API rejeitava com "Bad
  request". Corrigido pra `$('Normalizar Payload').item.json.numero_normalizado`
  no próprio helper.
- **Credencial Postgres ainda falhava TLS**, mascarado por
  `onError: continueRegularOutput` — o pooler do Supabase apresenta uma
  cadeia de certificado que falha a validação padrão de CA do Node sob
  `ssl: "require"` estrito. Um fix anterior (`204d1c0`) tinha resolvido o
  problema de rede (IPv6→pooler) mas não este; toda query real continuava
  falhando silenciosamente, virando um item de saída "normal" contendo o
  objeto de erro em vez de uma linha real — e o nó "Postgres Chat Memory"
  do Agent (sem esse `onError`) travaria a execução inteira assim que uma
  mensagem real chegasse. Corrigido com `allowUnauthorizedCerts: true`
  (removendo o campo `ssl`, que o schema de credencial do n8n exige ficar
  ausente nesse caso).
- **Vinculação de WhatsApp quebrada pra todo mundo** — a tela de vinculação
  instrui o profissional a digitar o número com `+` (formato
  internacional), mas o Router normaliza o JID da Evolution API pra
  dígitos-only antes de validar o código; a comparação `=` nunca batia.
  Migration nova (`20260824000001_fix_whatsapp_number_normalizacao.sql`)
  normaliza no ponto de escrita (`gerar_codigo_verificacao_whatsapp`) e
  corrige o dado já gravado.
- **`n8n_chat_histories` nasceria sem RLS, exposta pela `anon key`** — o nó
  de memória do Agent cria essa tabela sozinho no primeiro uso, e o
  comportamento padrão deste projeto Supabase (grant total a
  anon/authenticated em tabela nova de `public`) já causou exatamente esse
  problema uma vez antes (`20260727000004_lockdown_agent_tables.sql`). A
  tabela guardaria transcrição completa de conversa — nome, valores
  financeiros, texto livre de anamnese: dado de saúde. Migration nova
  (`20260824000002_lockdown_n8n_chat_histories.sql`) cria a tabela
  antecipadamente, com o schema exato que o nó espera (confirmado no
  código-fonte da lib usada por baixo, não adivinhado) e já travada
  (revoke + RLS sem policy), então o "CREATE TABLE IF NOT EXISTS" do nó
  vira no-op.
- **Webhook de entrada sem nenhuma autenticação** — qualquer um que
  descobrisse a URL (comitada em texto neste mesmo arquivo) podia forjar um
  payload `messages.upsert` se passando por qualquer número, inclusive um
  já vinculado a um profissional real, e disparar qualquer tool, incluindo
  as destrutivas. Confirmado ao vivo antes do fix: um `curl` não
  autenticado de fora rodava o pipeline inteiro. Corrigido com um segredo
  compartilhado novo (credencial `webhookSecret`, header
  `x-webhook-secret`), autenticação `headerAuth` no nó Webhook do Router, e
  o mesmo header configurado na Evolution API (`headers` no
  `POST /webhook/set/psifacil`). Path do webhook também trocado de
  `wa-inbound` (adivinhável) pra um segmento aleatório — reforço, não
  substitui a autenticação por header. Verificado ao vivo: `curl` sem o
  header → `403`; com o header certo → `200` e o pipeline roda normalmente.

Mais 5 Importants (I1-I5) corrigidos na mesma leva: erro de banco em
"Buscar Usuario Vinculado" não cai mais indistinguível de "usuário não
encontrado"; os 18 nós de tool do Agent trocaram `.item` por `.first()`
(referência ao trigger a partir de um nó de sub-tool, que pode falhar com
`.item` — e, numa rodada seguinte de re-revisão, a mesma troca foi aplicada
também no nó "Postgres Chat Memory", que não tinha `onError` e derrubaria o
workflow inteiro se misresolvesse); os 2 documentos deste repositório
citados acima foram atualizados pra refletir o estado real; Gemini/tool
falhando agora manda uma mensagem de desculpa em vez de deixar o
profissional sem resposta nenhuma; e os 5 scripts de provisionamento (`01`
a `05`) agora são idempotentes (checam `ids.json` antes de criar, fazem
PATCH/PUT em vez de duplicar).

**I6, deliberadamente fora deste fix wave:** o auto-reply do bot pra
qualquer estranho que mandar mensagem pro número (sem exigir vínculo
prévio) é uma consideração de produto/política — ban-risk tuning num canal
que o projeto já aceitou cientemente o risco (Evolution API self-hosted,
ver seção acima), não um defeito de código, e em aberto o bastante
(precisaria de rate limiting com estado persistente) pra não caber num fix
wave delimitado. Ficou pro usuário decidir diretamente, fora do escopo
desta correção.

**Achado incidental durante a verificação desta rodada, corrigido numa
re-revisão seguinte:** o nó "Google Gemini Chat Model" do Agent estava
configurado com `modelId: { __rl: true, mode: "id", value:
"models/gemini-3.5-flash-lite" }` — mas o nó real do n8n
(`LmChatGoogleGemini.node.ts`) lê o modelo de um parâmetro chamado
**`modelName`** (string simples), não `modelId`. O valor configurado era
silenciosamente ignorado e o nó caía no próprio default hardcoded da sua
definição (`models/gemini-2.5-flash`, pra `typeVersion: 1`) — foi esse
default, não o valor configurado, que a API do Gemini rejeitou com `404
... no longer available to new users`. O model id em si sempre esteve
correto (confirmado via chamada real à API ListModels do Google). **Corrigido**
(`03-workflow-agent-psicologo.mjs`): parâmetro trocado de `modelId`
(resource locator) pra `modelName: "models/gemini-3.5-flash-lite"` (string
simples). Verificado ao vivo disparando uma execução real do Agent: o erro
retornado pela API do Gemini agora mostra a URL correta
(`.../v1beta/models/gemini-3.5-flash-lite:generateContent`) — falhou só por
um `429` de créditos de conta esgotados (billing do Google Cloud, assunto
separado, não deste fix wave).

A baseline de `agent_audit_log` citada acima (**0 linhas**) já não reflete
o estado atual — a própria verificação ao vivo desta e da revisão anterior
já gravou pelo menos 1 linha real.

**Ainda pendente (depende de ação humana, não script):** resolver os
créditos/billing esgotados da conta Google (o `429` acima — sem isso
nenhuma chamada real ao Gemini funciona, mesmo com o `modelName` já
corrigido) e reconectar a instância `psifacil` da Evolution API
(`connectionStatus: close` hoje, precisa escanear QR code). Só depois dos
dois, rodar o roteiro de teste real mandando mensagens de verdade pelo
WhatsApp vinculado (consulta de agenda, cancelamento com confirmação,
protocolo `CONSULTORIO_AMBIGUO`, áudio → resposta fixa, vinculação por
código).

## Nova funcionalidade: sessões recorrentes (Semanal/Quinzenal/Mensal)

A pedido do usuário, "Nova Sessão" agora suporta recorrência: ao escolher **Tipo de Atendimento** = Semanal/Quinzenal/Mensal (em vez de Avulso), o sistema cria a sessão + uma série (`Recorrencia`) + todas as próximas ocorrências até ~3 meses à frente. Não existe uma "data final" escolhida pelo usuário — a recorrência é indefinida até ser cancelada, e o sistema sempre mantém ~3 meses de sessões futuras geradas.

- **Migration:** `20260729000001_add_recorrencias.sql` — tabela `Recorrencia` (paciente, frequência, horário, `data_inicio`, `gerado_ate`, `ativa`) + RLS igual ao padrão das demais tabelas + `Sessao.recorrencia_id` (nullable, null = sessão avulsa).
- **Geração de datas:** `web/lib/recorrencia.js` — `calcularProximaData` (soma 7/14 dias ou 1 mês com *clamp* pro último dia do mês em recorrência mensal), `gerarSessoesAteHorizonte`, `garantirRecorrenciasEstendidas`.
- **Renovação automática:** como o app não tem um scheduler/cron de verdade rodando ainda, a renovação é "preguiçosa" — `garantirRecorrenciasEstendidas()` é chamada no carregamento de Agenda e Painel, e estende qualquer recorrência cujo `gerado_ate` esteja a menos de 3 meses de hoje. **Quando o app for implantado de verdade, vale trocar isso por um cron real** (Vercel Cron ou Supabase `pg_cron`) chamando a mesma função — a lógica já está pronta pra isso, só falta o agendamento externo.
- **Cancelar recorrência:** tela nova `/recorrencias` (link no menu) lista as séries ativas com botão "Cancelar recorrência" — cancela todas as sessões futuras não realizadas da série de uma vez; sessões passadas/realizadas não são tocadas.
- **Financeiro:** extraído `calcularPrevisto()` (antes só existia inline no Painel) e reaproveitado também na tela Financeiro, que ganhou um card "Previsto (mês)" — assim as sessões futuras geradas pela recorrência aparecem como valor provisório do mês, não só do dia. **Bug corrigido durante a implementação:** o filtro inicial usava `status <> 'Cancelada'`, que por semântica de NULL do SQL excluiria sessões antigas com `status` nulo (dado legado) — trocado por um `or()` explícito incluindo status nulo.
- **Label renomeado:** "Dimensão de atendimento" → "Tipo de Atendimento" no formulário de Pacote (só o texto exibido; a coluna `dimensao_atendimento` no banco continua com esse nome).

**Não testado no navegador ainda** — só validado por `npm run build`. Vale testar: criar uma sessão Semanal e conferir se a série aparece em `/recorrencias` e se as próximas datas em `/agenda` estão corretas; testar o caso de recorrência mensal começando num dia 29/30/31 (mês curto pela frente); cancelar uma recorrência e confirmar que só as sessões futuras somem.

## Edição de sessão a partir do Painel/Agenda (2026-07-29)

A pedido do usuário: no Painel, a lista "Atendimentos de hoje" agora mostra **horário → nome → status** (antes era nome → horário → status), e cada linha é clicável, levando para `/sessoes/[id]/editar`.

- **Nova tela `/sessoes/[id]/editar`** (`SessaoEditForm.js`): permite alterar paciente, data, horário, duração e tipo de atendimento de uma sessão pontual, e tem um botão "Cancelar esta sessão".
- **Decisão de design:** "excluir" foi implementado como **cancelamento** (`status = 'Cancelada'`), não como `DELETE` de verdade — segue o mesmo padrão já usado em `/recorrencias` e é mais seguro, já que uma sessão realizada pode ter `PagamentoSessao`/`Recibo`/`LancamentoFinanceiro` vinculados por chave estrangeira (um `DELETE` de verdade falharia nesses casos). Editar uma sessão individual não afeta a recorrência/série a que ela pertence.
- **Novas Server Actions** em `lib/actions/sessoes.js`: `atualizarSessao(sessaoId, ...)` e `cancelarSessao(sessaoId)`.
- A tela `/agenda` também ganhou um link "Editar" em cada linha (além dos já existentes "Registrar Atendimento"/"Registrar Pagamento").
- Validado só por `npm run build` — ainda não testado no navegador.

## Agenda com visualização em calendário (2026-07-29)

A pedido do usuário (referência visual: um app de calendário estilo Kanban semanal), a tela `/agenda` ganhou navegação por período e duas novas visualizações:

- **Navegação:** botões "‹ Hoje ›" acima das abas Dia/Semana/Mês, deslocando a data-base por 1 dia/7 dias/1 mês (`deslocarData` em `lib/periodo-agenda.js`) e mostrando o período atual por extenso (`formatarRotuloPeriodo`).
- **Visão Semana** (`components/AgendaGrade.js`): grade de colunas (uma por dia), cada uma com cartões coloridos por status (azul = Marcada, verde = Realizada, cinza/riscado = Cancelada), clicáveis para `/sessoes/[id]/editar`.
- **Visão Mês** (`components/AgendaMes.js`): grade de calendário tradicional (semanas × 7 dias, incluindo dias de padding do mês anterior/seguinte), até 3 sessões por célula + "+N mais"; clicar num dia leva para a visão Dia daquela data.
- **Visão Dia:** mantida como lista detalhada (não virou grade) porque é onde ficam as ações "Registrar Atendimento"/"Registrar Pagamento"/"Editar" — a visão Semana/Mês é só pra navegação/visão geral, sem cramar esses botões em cartões pequenos.
- Cores seguem a paleta já existente do app (azul `--color-primary`, navy, muted, verde/vermelho já usados em outras telas para status) — não foram introduzidas cores novas do print de referência.

Validado só por `npm run build` — ainda não testado no navegador.

## Nome do produto — DEFINIDO: PsiFácil (2026-07-29)

O usuário já contratou o domínio `psifacil.com.br` — nome definitivo, substituindo "Sua Terapia" (as 5 sugestões anteriores — Ecoa, Acolha, Vivaz, Zelora, Enraíza — ficam registradas na seção 3 do plano arquitetural só como histórico, não foram usadas).

- Atualizado `web/app/layout.js` (title/metadata) e o cabeçalho do app (`web/app/(app)/layout.js`) e as 3 telas de auth (login/esqueci-senha/redefinir-senha) pra mostrar "PsiFácil" em vez de "Sua Terapia".
- **Logotipo:** criado um placeholder simples em `web/public/logo.svg` (símbolo Ψ + tipografia "PsiFácil", cores da paleta), já em uso no cabeçalho e nas telas de login/recuperação de senha. É só um wordmark SVG gerado por código — não tenho ferramenta de geração de imagem, então se o usuário quiser algo mais elaborado (ícone ilustrado, variações de marca) vai precisar de um designer ou ferramenta de IA de imagem à parte.
- Nomes de tabela/schema no Supabase continuam com nomenclatura antiga (ex: `Usuarios`, `Consultorio`) — isso é interno, não precisa mudar por causa do rebrand.

## Visão geral: dois projetos paralelos no mesmo Supabase

1. **Agente de WhatsApp** (arquitetura completa no plano, seções 1-4) — n8n + Claude + WhatsApp Cloud API + RPC functions `security definer`. Schema/RPCs/RLS já aplicados no banco real (ver abaixo). O n8n em si (a orquestração) **ainda não foi construído** — só a base de dados está pronta para receber esse trabalho.
2. **App Next.js** (`web/`, plano seção 5) — substitui o FlutterFlow por completo. **As 19 telas do PRD original estão implementadas e o build passa limpo.** Falta testar boa parte disso no navegador de verdade (ver "O que ainda precisa de teste manual" abaixo).

Os dois acessam o mesmo Supabase (projeto `rohulajgyxdangxfurha`) por caminhos diferentes: o app Next.js sempre como `authenticated` (RLS protege), o agente de WhatsApp sempre como `service_role` via RPC functions — nunca se misturam.

## O que já foi feito no Supabase (aplicado no banco real)

Migrations aplicadas com sucesso em `rohulajgyxdangxfurha` (arquivos em `supabase/migrations/`):

- `20260727000001_add_whatsapp_agent.sql` — `whatsapp_number`/`whatsapp_verified` em `Usuarios`, tabela `whatsapp_verificacao_codigos`, `agent_sessions`, `agent_audit_log`, `lembretes_enviados`, opt-in em `Paciente`, tabela nova `Recibo` (não existia antes).
- `20260727000002_create_agent_rpc_functions.sql` — as 12 RPC functions (11 tools do agente + helper), exclusivas de `service_role`.
- `20260727000003_enable_rls_policies.sql` — RLS habilitada em todas as 10 tabelas reais + `Recibo`, políticas por `owner = auth.uid()` (com bypass admin), tratamento especial para `PagamentoSessao`/`Usuarios`/lookups, `default auth.uid()` na coluna `owner` de todas as tabelas que a têm, `security_invoker` na view `v_resumo_financeiro_mensal`.
- `20260727000004_lockdown_agent_tables.sql` — correção de segurança encontrada durante a verificação: as 4 tabelas novas da migration 000001 tinham grant total (select/insert/update/delete/truncate) aberto para `anon`/`authenticated` por padrão do Supabase. Revogado + RLS habilitada (deny-all) nessas 4 tabelas.
- `20260727000005_fix_text_casing.sql` — correção encontrada ao construir a Fase 4 do app: as funções `agent_registrar_pagamento_sessao`, `agent_marcar_atendimento_realizado`, `agent_agendar_sessao_avulsa` e `agent_cancelar_sessao` escreviam `'receita'`/`'realizada'`/`'cancelada'`/`'marcada'`/`'avulso'` em minúsculo, mas a convenção real do banco (confirmada nos dados existentes) é capitalizada: `'Receita'`/`'Despesa'`, `'Avulso'`/`'Semanal'`/etc., e a view `v_resumo_financeiro_mensal` soma por `tipo = 'Receita'` exato. Sem essa correção, pagamentos/sessões registrados pelo agente de WhatsApp ficariam invisíveis pro resumo financeiro e incoerentes com o que o app Next.js escreve.

**Verificação feita e confirmada** (scripts em `scripts/verificar_rls*.mjs`, `scripts/diagnostico_*.mjs` — mantidos como referência/documentação do que foi checado):
- RLS isola corretamente por usuário (paciente real = 3 resultados logado como o dono; 0 resultados logado como UUID aleatório).
- Tentativa de inserir um registro com `owner` de OUTRO usuário válido é bloqueada pela policy (não só pela FK).
- Default `auth.uid()` preenche `owner` automaticamente quando o insert não especifica.
- Grants abertos nas tabelas do agente foram fechados e reconfirmados.

**Schema real do banco** (divergente do documentado no PDF do PRD original — ver seção 5 do plano arquitetural para o mapeamento completo): tabelas em PascalCase com aspas duplas, IDs `bigint` (não uuid), ownership via coluna `owner` direta na maioria das tabelas, valores de texto tipo enum capitalizados (`'Receita'`, `'Avulso'`, `'Realizada'`...).

## App Next.js (`web/`) — as 19 telas do PRD, completas

Scaffold: Next.js 16.2.12 (App Router, JavaScript puro, Tailwind CSS, `@supabase/ssr`), rodando em `web/` com `package.json` próprio.

**Atenção para quem continuar isto depois:** essa versão do Next.js é mais nova que o comum — o arquivo de proxy/middleware se chama **`proxy.js`** (não `middleware.js`, que foi descontinuado), e funções como `cookies()`/`params`/`searchParams` são assíncronas (`await`). Antes de mexer em rotas/auth, vale reler `web/node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md`.

### Estrutura por área

- **Auth**: `proxy.js` + `lib/supabase/{client,server,proxy}.js`, login/logout/esqueci-senha/redefinir-senha (`app/(auth)/...`, `lib/actions/auth.js`), `app/auth/callback/route.js`.
- **Layout**: `app/(app)/layout.js` com nav + seletor de consultório ativo via cookie simples (`lib/consultorio-ativo.js`, sem tabela nova).
- **Consultórios**: lista/novo/editar (`app/(app)/consultorios/...`).
- **Pacotes de Cobrança**: lista/novo/editar, usando os lookups `TipoAtendimento`/`TipoCobranca` (`app/(app)/pacotes/...`).
- **Pacientes**: lista com busca e "próxima sessão", novo, detalhe com histórico de sessões, editar (`app/(app)/pacientes/...`). Campo "Consultório" removido do form de Novo Paciente — usa o consultório ativo do seletor global (simplificação intencional vs. PRD original).
- **Agenda**: abas dia/semana/mês, Nova Sessão (tipo pré-preenchido pelo pacote do paciente), Registro de Atendimento, links contextuais de "Registrar Pagamento" quando já realizada (`app/(app)/agenda/...`, `app/(app)/sessoes/[id]/registrar`).
- **Painel Inicial**: atendimentos do dia reais + "previsto" calculado; "realizado"/"inadimplentes" ficaram sem dado até a Fase 4 existir, agora já preenchidos.
- **Financeiro**: Contas (lista/nova), Lançamentos (lista com filtros conta/tipo/período, novo), Pagamento da Sessão (gera `LancamentoFinanceiro` + `PagamentoSessao` automaticamente), Financeiro (resumo do mês via `v_resumo_financeiro_mensal` + lista de inadimplentes) — `app/(app)/financeiro/...`, `app/(app)/sessoes/[id]/pagamento`.
- **Recibos**: lista de sessões elegíveis (realizada + sem recibo ainda) com botão gerar, + lista de recibos já emitidos (`app/(app)/recibos`).

### Decisões/padrões que valem saber antes de mexer

- **Nenhum insert seta `owner` explicitamente** — todas as tabelas relevantes têm `default auth.uid()` (migration 000003), e a policy de RLS aceita o valor do default. Isso é uma simplificação real em relação ao que o plano original recomendava ("sempre setar owner explícito no código"); funciona porque o default é aplicado antes da checagem de RLS.
- **`Sessao` não tem coluna `consultorio`** — todo filtro por consultório ativo em sessões passa por um embed `Paciente!inner(...)` do PostgREST.
- **`PacoteCobranca.dimensao_atendimento`/`dimensao_cobranca` não têm FK declarada** — o embed automático do PostgREST não funciona aí; `lib/data/pacotes.js` busca os lookups à parte e cruza na aplicação.
- **Textos-enum são capitalizados** (`'Receita'/'Despesa'`, `'Marcada'/'Realizada'/'Cancelada'`, `'Avulso'/'Semanal'/...`, `'Dinheiro'/'Pix'/'Cartão'`) — confirmado contra dados reais existentes, não assumido do PRD (que usava minúsculo). `Sessao.status` de sessões antigas está `null` — o código trata `status` ausente como "ainda pendente" (mesmo efeito de "Marcada"), não força comparação exata.
- **`ContaFinanceira.tipo`** é texto livre na prática (dados de teste têm `"Pacote Básico"`/`"Conta Corrente"`, sem relação com o enum do PRD) — o form novo usa "Conta Corrente"/"Conta Poupança" como convenção daqui pra frente, sem alterar dados antigos.

## O que já foi testado no navegador (pelo usuário) vs. só testado por build

**Testado e funcionando de verdade:** login, seletor de consultório, cadastro/edição de consultório (Fase 1). Durante esse teste, 2 bugs reais foram encontrados e corrigidos:
- Sobrou `web/app/page.js` (boilerplate do `create-next-app`) conflitando com `web/app/(app)/page.js` — os dois mapeavam pra `/`. Removido.
- Recuperação de senha falhava porque `uri_allow_list` do Supabase Auth só tinha o domínio do FlutterFlow. Adicionado `http://localhost:3000/*` via Management API (mantendo a entrada do FlutterFlow).

**Só validado por `npm run build` (compilação/tipagem OK), NÃO testado clicando no navegador:** Pacotes, Pacientes, Agenda, Nova Sessão, Registro de Atendimento, Painel Inicial real, Contas, Lançamentos, Pagamento da Sessão, Financeiro, Recibos. Build limpo garante que o código compila e as rotas existem — não garante que a lógica de negócio bate com o que o usuário espera na tela. Recomendo testar cada uma na sequência das fases antes de considerar isso "pronto".

**Achado, não corrigido ainda:** o template de e-mail de recuperação de senha configurado no Supabase tem um bug — `{{ .ConfirmationURL }}LoginRedefinirSenha` concatena texto direto na URL sem separador, o que provavelmente quebra o link em produção também. Revisar em Supabase → Authentication → Email Templates → Reset Password.

**Atenção para produção:** o projeto usa o mailer de teste embutido do Supabase (limite de 2 e-mails/hora) — precisa de SMTP próprio (Resend, Postmark etc.) antes do lançamento real.

## Configuração desta sessão (fora do código do produto)

- `C:\Users\Administrador\.claude\CLAUDE.md` (global, todos os projetos): diretriz de usar agentes de maior potencial só pra orquestração e delegar execução a agentes mais custo-efetivos.
- `Psicologia/.claude/settings.json` (só este projeto): `permissions.allow: ["PowerShell"]` — comandos PowerShell não pedem mais aprovação individual aqui.

## Bug real encontrado no teste manual (Fase 2-5): ids bigint como string

Ao testar Pacientes/Painel no navegador, apareceu erro `invalid input syntax for type bigint: "null"` e depois listas vazias mesmo com dados existentes. Causa raiz: o Supabase devolve colunas `bigint` como **string** em JSON (para não perder precisão), mas várias comparações no código faziam `Number(cookie/select) === id_vindo_do_banco`, e `3 === "3"` é sempre `false` em JavaScript. Isso quebrava silenciosamente: o seletor de consultório sempre voltava pro primeiro da lista (nunca respeitava a troca), o preenchimento automático de valor/tipo pelo pacote, e filtros por consultório.

Corrigido criando `web/lib/normalizar-ids.js` (converte campos de id pra `Number` logo ao ler do banco) e aplicando em todas as funções de `lib/data/*.js`, além de criar `getConsultorioAtivoResolvido()` em `lib/consultorio-ativo.js` (resolve cookie → primeiro consultório como fallback, usado por toda página que precisa do consultório ativo — antes só o layout tinha esse fallback, as páginas filhas usavam o cookie cru). De quebra, também corrigi `listarPacientes` pra considerar sessões com `status` nulo (dado legado) como pendentes em vez de exigir `status = 'Marcada'` exato.

Também descoberto: existem hoje **4 consultórios** (Botafogo, CENTRO, Macapá, Tijuca) e **4 pacientes**, sendo que 2 pacientes têm `consultorio = null` (dado legado, de antes desta sessão) — não aparecem em nenhuma lista por consultório até alguém editar e vincular um consultório a eles.

## Novo design system (2026-07-28), baseado em `Telas de modelo/`

O usuário pediu pra seguir o padrão visual dos mockups em `Telas de modelo/` (case de um app mobile de saúde, com uma tela de "Style Guide" explícita) em todas as telas do app daqui pra frente. Tokens extraídos direto do style guide:

- **Fonte:** Nunito (carregada via `@import` de Google Fonts no `globals.css` — não usei `next/font/google` porque esse build/ambiente não tem acesso de rede pra baixar fontes em tempo de build; `@import` funciona porque quem busca a fonte é o navegador do usuário, não o servidor).
- **Cores:** azul `#7FB2EE` (primário/botões), navy `#253041` (títulos/texto forte), cinzas `#949AA9` (texto secundário) e `#D2DBED` (bordas), fundo `#EBECEF`, superfícies brancas.
- **Componentes compartilhados** criados em `web/app/globals.css` (`@layer components`): `.page-title`, `.card`, `.field`, `.btn-primary`, `.btn-outline`, `.btn-dark`, `.link`, `.empty-state` — botões em formato pílula, cards com cantos bem arredondados e sombra leve, inputs arredondados, como nos mockups.
- Todas as ~20 telas e formulários já construídos foram migrados pra usar essas classes (troca mecânica das classes Tailwind antigas por essas novas, via busca e substituição em massa — sem mudar a estrutura/lógica de nenhuma tela).
- **Não verificado visualmente por mim** (sem navegador neste ambiente) — só validado que o build compila sem erro. Vale abrir no navegador e conferir se o resultado visual está bom antes de seguir construindo coisas novas em cima desse padrão.
- Esse padrão (classes `.page-title`/`.card`/`.field`/`.btn-primary`/etc.) deve ser reaproveitado em qualquer tela nova construída daqui pra frente, em vez de reescrever Tailwind cru.

## Pedido do usuário: remoção do seletor/filtro de consultório (2026-07-28)

A pedido explícito, removido todo o mecanismo de "consultório ativo": o seletor no menu, o cookie que guardava a escolha, e o filtro por consultório em Pacientes/Agenda/Painel/Financeiro/Recibos. Agora essas telas mostram **tudo** do usuário logado (todos os consultórios juntos), sem esconder nada. Arquivos deletados: `web/components/ConsultorioSelector.js`, `web/lib/consultorio-ativo.js`, `web/lib/actions/consultorio-ativo.js`.

O campo "Consultório" **voltou** a aparecer (obrigatório) no formulário de Novo/Editar Paciente — assim o dado continua sendo registrado, só não é mais usado pra filtrar nada agora. A geração de recibo (`gerarRecibo`) passou a derivar o consultório automaticamente a partir do paciente da sessão, em vez de depender de um consultório "ativo" global.

**Combinado com o usuário:** um filtro por consultório (via botão "Filtrar" em cada tela) fica para depois — não implementado ainda.

## Correção aplicada (2026-07-29): template de e-mail de recuperação de senha

O bug encontrado antes (`{{ .ConfirmationURL }}LoginRedefinirSenha` — texto grudado na URL sem separador) foi corrigido via Management API do Supabase. Template agora só usa `{{ .ConfirmationURL }}` puro. SMTP próprio (Resend/Postmark) ainda **não configurado** — continua no mailer de teste do Supabase (2 e-mails/hora).

## Configuração global de permissões (2026-07-29)

A pedido do usuário, `permissions.defaultMode` setado como `"acceptEdits"` em `~/.claude/settings.json` (global, todas as sessões/projetos) — mudanças de arquivo não pedem mais confirmação individual. Nota: essa máquina tem outras sessões/projetos ativos (FacilitadorSped, CF Importar Nasajon) compartilhando esse mesmo arquivo global; uma primeira tentativa de gravação foi sobrescrita por uma corrida entre sessões, a segunda tentativa vingou.

## Próximos passos

1. **Testar manualmente cada tela** das Fases 2-5 (lista acima) — é o item mais importante antes de considerar o app pronto.
2. Construir o workflow n8n do agente de WhatsApp (nada disso foi começado — só a base de dados/RPCs existe).
3. Logotipo: existe um placeholder simples (`web/public/logo.svg`) — avaliar se o usuário quer evoluir pra algo mais elaborado (designer ou ferramenta de imagem).
4. Configurar SMTP próprio (Resend/Postmark etc.) antes de produção — mailer de teste do Supabase tem limite de 2 e-mails/hora.

## Comparativo PF x PJ (item 36, 2026-11-14)

Página pública `/comparativo` (Carnê-Leão x Simples Nacional, Anexo III) com captura de lead (`Lead.origem='comparativo'`, LeadNota com resumo, e-mail ao ADM). Migration `20261114000001` aplicada em produção; 33 testes do cálculo passam; fluxo principal verificado em produção com dados descartáveis (apagados). Não verificado: resultado em 375px real, estados PJ negativo/dividendos/empate, honeypot, `/cadastro?origem=comparativo`. Pendências: deploy no EasyPanel (token), conferir o limite de isenção de R$ 5.000 (bruto x base líquida), polimentos de a11y/UX. A ação pública já foi endurecida (limites, dedupe, logs). Os números foram validados por um contador em 2026-11-14; o `noindex` foi removido e a página está no sitemap. Detalhes no `docs/backlog.md` (item 36).

**2026-12-16:** o formulário passou a pedir só Receita mensal e Despesa mensal (total, sem categorias). O honorário do contador deixou de ser campo e virou premissa fixa de R$ 300 no cálculo da PJ (`contadorPadrao`).

## 2026-12-29 — LGPD: retenção do histórico do agente e transparência (entrega 1 de 3)

- Migration `20261228000001_expurgo_historico_agente` **aplicada em produção**: `n8n_chat_histories.criado_em`, função `expurgar_historico_agente()` (30 dias de conversa, 90 de log do agente; só `service_role` executa) e job `pg_cron` diário `expurgo-historico-agente` às 03:00 de Brasília. Na primeira execução saíram 11 linhas antigas de `agent_audit_log` (testes de ago/set); as 316 mensagens de conversa expiram a partir de 2027-01-28.
- Páginas `/privacidade` e `/termos-operador` (minuta em revisão jurídica; lista de suboperadores em `lib/privacidade-conteudo.js`, precisa de conferência do dono). Dependem de deploy.
- Decisões: criptografia por coluna adiada (a chave teria que ficar no banco; ganho só contra vazamento de backup); acesso do admin ao conteúdo clínico mantido durante o piloto, e a política declara isso.
- Próximas entregas: 2 consentimento do paciente pelo link de completar cadastro; 3 exportação do prontuário, arquivamento e guarda.

## 2026-12-29 — LGPD entrega 2: ciência da privacidade

- Migration `20261229000001_ciencia_privacidade.sql` (aplicada em produção): tabela append-only `CienciaPrivacidade` (RLS: só o dono lê; escrita só por RPC), `enviar_proposta_completar_cadastro` agora exige ciência (nova assinatura com `p_ciencia jsonb`) e `registrar_ciencia_manual`.
- Link "completar cadastro": bloco Privacidade com checkbox obrigatório e declarante (próprio ou responsável legal + nome). Ficha do paciente: selo (pendente / ciente / ciente de versão anterior) e botão "Registrar ciência (colhida em sessão)".
- Só registra: nada bloqueia por falta de ciência. Versão do texto vem do servidor (`VERSAO_TEXTO`).
- Atenção ao implantar: até o deploy do app, o envio do link antigo falha (assinatura da RPC mudou).
- Verificação: ensaio da migration (rollback) OK, 382 testes, smoke 14/14 em preview, sem resíduo.

## 2026-12-29 — LGPD entrega 3: direitos do titular e guarda

- Migration `20261229000002_titular_e_guarda.sql` (aplicada em produção): `EventoTitular` (append-only), `ultimo_registro_clinico`, `registrar_exportacao_paciente` e `anonimizar_paciente` (prazo padrão 20 anos, constante em `web/lib/guarda.js`).
- Ficha do paciente: bloco "Dados e guarda" (situação da guarda, exportar dados, anonimizar quando o prazo vence e o paciente está desativado). Exportação em página imprimível e JSON; cada exportação fica registrada.
- Excluir paciente passa a recusar quando há anamnese (prontuário em guarda). O banco já recusava sessão, cobrança e recibo.
- Anonimização em vez de exclusão física depois do prazo: sessões, cobranças e recibos ficam (guarda fiscal e FKs). Decisão a confirmar na revisão jurídica, junto com o prazo de 20 anos (Res. CFP 001/2009: mínimo 5 anos; Lei 13.787/2018: 20 anos).
- Verificação: ensaio da migration (rollback) OK, 389 testes, smoke 12/12 em preview, sem resíduo.
- Risco conhecido: via API direta com token de dono ainda dá para apagar paciente que só tenha anamnese (sem trigger, porque os smokes limpam dados assim).
