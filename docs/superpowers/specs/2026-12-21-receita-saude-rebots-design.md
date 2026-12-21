# Receita Saúde automático via Rebots (com a exportação em arquivo como alternativa)

## Intenção

Hoje o PsiAgente só gera o arquivo do Carnê-Leão: o profissional baixa o `.txt`, entra no
e-CAC e importa. O dono quer oferecer a emissão automática do recibo do Receita Saúde,
contratando a API da Rebots, sem tirar a exportação. O profissional escolhe o modo na
própria configuração, acompanha quantos recibos emitiu por mês (o profissional paga sempre
R$ 0,31 por processamento, emissão ou cancelamento; o pacote contratado com a Rebots é do
dono e não aparece para o profissional) e, depois de emitido, o recibo segue
sozinho para o paciente por e-mail e WhatsApp, com cópia para o profissional.

## Objetivos

1. Chave por profissional: **Exportação em arquivo** (como é hoje) ou **Emissão automática
   (Rebots)**. Rebots só liga depois de um checklist cumprido.
2. Emitir e cancelar recibos pela API da Rebots, acompanhando cada um até o resultado (a
   resposta chega depois, por callback), com o erro à vista quando falhar.
3. Tela de acompanhamento: recibos por status e consumo por mês (emissões + cancelamentos,
   valor do mês = processamentos × R$ 0,31, sem franquia nem desconto).
4. Depois do callback de sucesso: PDF oficial por e-mail (e WhatsApp, quando permitido) ao
   pagador, mais uma cópia por e-mail ao profissional.
5. Nunca emitir o mesmo pagamento duas vezes, nem por Rebots e por arquivo ao mesmo tempo.

## Não-objetivos

- Cobrar do profissional os R$ 0,31 por processamento (Asaas ou outro meio). A primeira versão só mostra o valor.
  Há uma tabela de leitura para o admin conferir o mês.
- Contratar a Rebots, subir o certificado A1 da PsiAgente ou pedir a liberação da rota de
  emissão: é do dono (ver Pendências).
- Emitir recibos retroativos de quem já usava o arquivo (só pagamentos a partir da ativação).
- Aviso automático ao paciente quando o recibo é cancelado.
- Outras profissões: o código de ocupação é 255 (psicólogo); o modelo guarda o código, mas a
  tela só oferece psicólogo.
- Trocar a exportação: ela continua, e só ganha o ajuste de não repetir o que a Rebots emitiu.

## Antimetas (falha mesmo que "funcione")

- Guardar a senha do gov.br de alguém.
- Qualquer coisa de sandbox chegar ao paciente, ou parecer um recibo válido.
- Falha que custa ao profissional (multa de R$ 100/mês por não emitir ou emitir com erro, mais
  o custo do processamento) ficar silenciosa.
- Emissão em dobro: pelo callback repetido, pelo clique duplo, pelo gatilho mais a varredura,
  ou por trocar de modo no meio do mês.

## O que a documentação e o sandbox confirmaram (2026-12-21)

Fonte: documentação v2.1 da Rebots (mar/2026), OpenAPI da API e chamadas reais ao sandbox com
dados fictícios.

- **Quem emite é a PsiAgente.** Um certificado A1 do CNPJ da empresa (enviado uma vez) atende a
  todos os emissores. Cada profissional dá procuração e-CAC à empresa; sem ela o callback
  traz `ISSUE_ERROR_31`.
- **Fluxo:** `POST /auth/token` -> `POST /issuers` (cria/ativa o emissor, CPF imutável) ->
  `POST /endpoint` (um callback para a plataforma toda, com token no header) ->
  `POST /receipts` (`issue`/`cancel`). A resposta só confirma o registro; o resultado vem por
  callback (`data.success`, `key`, `file_url`, `status_message`, `original_action`, `test`).
- **Token único:** um token novo revoga o anterior (confirmado: o antigo responde 401
  `AUTH_ERROR_004`).
- **Callback:** reenvia por até 48 h até receber HTTP 200; depois do 200 a Rebots apaga os
  dados. O PDF vem por URL expirável (5 min no sandbox). Não há endpoint de consulta.
- **Sandbox:** dispara o callback na hora, síncrono, **se houver endpoint cadastrado** (URL
  HTTPS pública); a chave sai com prefixo `SANDBOX`; `DELETE /sandbox/reset` apaga os dados do
  cliente de teste. Não passa pela Receita, então não valida regra fiscal.
- **Validações confirmadas:** `receipt_id` repetido -> 409 `RECEIPT_ERROR_023`; pagador = emissor ->
  400 `013`; data futura -> 400 `017`; descrição vazia é aceita; beneficiário opcional;
  cancelar duas vezes -> 400 `022`; recibo inexistente -> 422 `021`; emissor desativado -> 403
  `007`. Só alguns códigos permitem reenviar com o mesmo `receipt_id` (31, 32, 35, 39, 40, 42,
  43, 44, 45, 54, 55, 56).
- **Bloqueios que só aparecem em produção** (vêm no callback): procuração (`31`), mensagens
  obrigatórias não lidas na caixa postal e-CAC da PsiAgente (`32`, trava **todos** os
  profissionais), certificado vencido (`30`/`35`), verificação em duas etapas ativa na conta
  do profissional (`39`, a documentação manda desativar), cadastro no Carnê-Leão (`40`, `42`,
  `44`), registro profissional (`43`, `45`), prazo do ano-calendário (`52`), prazo de
  cancelamento de 10 dias (`60`).
- **Divergência a resolver com a Rebots:** o OpenAPI (v2.0.0) lista 230 como Psicólogo e 255
  como Nutricionista; a documentação v2.1 e o manual da Receita (v2.1) dizem 255 = Psicólogo.
  O desenho usa **255**. O sandbox aceita os dois e não ajuda a decidir.

## Abordagens consideradas

- **A. Espelhar o pipeline da NFS-e (escolhida como proposta).** Tabela própria de emissões
  com status, gatilho depois do recebimento, varredura periódica pelo n8n, entrega por canal
  com reivindicação (sem enviar duas vezes), alertas por e-mail ao profissional. Vantagem: o
  padrão já roda em produção e as armadilhas conhecidas (concorrência, reenvio, ambiente)
  estão resolvidas. Custo: parte do código se parece com o da NFS-e.
- **B. Tudo em workflow n8n.** Menos código no app, mas perde teste automatizado, tipagem das
  regras e rastreio por recibo, e o callback precisa de qualquer jeito de uma rota no app.
- **C. Chamar a Rebots direto da tela, sem fila.** Mais simples, mas o resultado é assíncrono
  e sem varredura um callback perdido deixa o pagamento sem recibo para sempre.

## Desenho

### Dados (uma migration)

- **`ReceitaSaudeEmissor`** (1 por profissional, `owner` único, RLS por dono):
  `modo` (`exportacao` | `rebots`, padrão `exportacao`), `emissao_automatica` (bool),
  `liberado` (bool, só o admin altera: controla quem pode usar e o piso de emissores da
  Rebots), `issuer_code` (gerado, estável), `cpf_emissor` e `registro_emissor` (cópias do
  que foi enviado à Rebots), `occupation_code`, `aceite_em` + `aceite_versao` (termo de
  autorização), `procuracao_declarada_em`, `duas_etapas_conferida_em`, `emissor_ativo_em`,
  `ativado_em` (marco: só pagamentos com recebimento a partir desta data entram),
  `bloqueio_codigo` / `bloqueio_mensagem` / `bloqueio_em` (último erro que impede qualquer
  emissão: procuração, duas etapas, cadastro).
- **`ReciboReceitaSaude`** (1 por recibo; o `id` identity é o `receipt_id` enviado à Rebots:
  único para sempre, nunca reaproveitado): `owner`, `recebimento`, `paciente` (beneficiário),
  `cpf_pagador`, `cpf_beneficiario`, `valor`, `data_pagamento`, `descricao`, `ambiente`
  (`sandbox` | `producao`, vindo do endereço da API), `status`
  (`fila` -> `processando` -> `emitido` | `erro`; `emitido` -> `cancelando` -> `cancelado`),
  `chave`, `pdf_base64`, `erro_codigo`, `erro_mensagem`, `erro_reenviavel`, `tentativas_envio`,
  `emitido_em`, `cancelado_em`, `motivo_cancelamento`, entrega (`enviada_email_em`,
  `enviada_whatsapp_em`, `copia_profissional_em`, `tentativas_entrega`, `ultimo_erro`),
  `alertada_em`. Transições: `fila` -> `processando` -> `emitido` | `erro`; `emitido` ->
  `cancelando` -> `cancelado`, ou de volta a `emitido` com `ultimo_erro` quando o cancelamento
  falha (por exemplo prazo vencido, `60`). Índice único parcial: no máximo um recibo "ocupando
  o lugar" por (`recebimento`, `paciente`), isto é, status `fila`, `processando`, `emitido`,
  `cancelando`, ou `erro` reenviável (esse é reaproveitado, com o mesmo `receipt_id`). Erro
  definitivo (por exemplo `50`, CPF do pagador inexistente) e `cancelado` liberam o lugar: o
  botão "Emitir de novo" cria **outro** recibo, com `receipt_id` novo, e o antigo fica como
  histórico.
- **`ReceitaSaudeProcessamento`** (lançamento de consumo, 1 por callback recebido): `owner`,
  `recibo`, `acao` (`issue`|`cancel`), `tentativa` (o `tentativas_envio` do recibo no momento
  do envio, que o callback herda), `sucesso`, `ambiente`, `ocorrido_em`. Único por (`recibo`,
  `acao`, `tentativa`): o callback repetido da mesma tentativa não conta duas vezes, e uma nova
  tentativa depois de corrigir um erro conta de novo. O mês é o de Brasília.
- **`ReceitaSaudeToken`** (1 linha por ambiente): token atual, `obtido_em`, reserva de renovação
  (`renovando_ate`).
- **`RecebimentoSessao.recibo_receita_saude`** (FK): quais linhas de pagamento o recibo cobre.
  Ao emitir por Rebots, também preenche `carne_leao_gerado_em` (só em produção), para a
  exportação nunca repetir; a exportação já consulta esse campo.
- Gatilho no banco: recusa excluir ou mudar a data de um recebimento que tenha recibo
  `processando`/`emitido`/`cancelando` (mensagem: cancele o recibo antes), como a NFS-e faz.

### Regras puras (`web/lib/receita-saude/`, com testes)

- **Elegibilidade e agrupamento:** um recibo por (recebimento × paciente beneficiário), valor =
  soma de `valor_aplicado` das linhas, data = data do recebimento, pagador e beneficiário como
  `resolverRecebimentoSessao` já resolve (reaproveita `lib/data/carne-leao.js`). Só entra
  paciente com documento "recibo" e recebimento a partir de `ativado_em` sem recibo ativo e
  sem `carne_leao_gerado_em`.
- **Validação local antes de gastar um processamento:** CPFs válidos (dígitos verificadores),
  pagador diferente do emissor, valor > 0 e ≤ 99.999.999,99, data não futura, prazo do
  ano-calendário (até o último dia de fevereiro do ano seguinte), descrição ≤ 255. Pagamento
  que falha vai para a lista de pendências com o motivo, sem chamar a Rebots.
- **Descrição:** "Atendimento psicologico" (uma sessão) ou "Atendimentos psicologicos realizados
  em: dd/mm/aaaa, ..." (várias), como o arquivo atual.
- **Consumo:** conta callbacks de ambiente `producao` por mês de Brasília; mostra emissões,
  cancelamentos, os que falharam (separados, ver Pendências) e o valor (processamentos ×
  R$ 0,31). Não há franquia: o pacote que o dono assina com a Rebots não aparece para o
  profissional. O preço unitário fica em um só arquivo (`constantes.js`).
- **Mapa de erros:** código -> mensagem em português, de quem é a ação (profissional, PsiAgente,
  Rebots) e se reenvia com o mesmo `receipt_id`.
- **Entrega:** canais pela mesma regra de `canaisDeEntrega` (produção; e-mail se houver; WhatsApp
  só com telefone válido e opt-in do paciente), destinatário pelo mesmo critério da cobrança
  (e-mail do responsável, senão do paciente vinculado, senão do próprio).

### Servidor

- **Cliente da Rebots** (`rebots-client.js`): base e credenciais por variável de ambiente;
  token guardado em `ReceitaSaudeToken`; no 401 (`004`/`005`) renova **uma vez** com reserva
  de renovação (quem perde a reserva espera e relê), nunca em paralelo, porque um token novo
  revoga o outro. Erros HTTP viram resultado tipado; 5xx/timeout deixam o recibo em `fila`
  para a varredura repetir.
- **Gatilho:** depois de registrar um recebimento (`criarRecebimento` e os fluxos que o usam),
  em `after()` como a NFS-e: cria os recibos elegíveis e envia os que estão `fila`, se
  `modo = rebots`, `emissao_automatica` ligada, emissor ativo e sem bloqueio.
- **Callback** (`POST /api/receita-saude/callback`): confere o token do header em tempo
  constante contra dois segredos, o do sandbox e o de produção (o que bateu identifica o
  ambiente, pois cada tenant da Rebots registra o seu callback para a mesma rota); acha o recibo
  por `receipt_id` + `issuer_code`; idempotente; no sucesso baixa o PDF **antes** de responder
  e grava tudo na mesma operação; se qualquer passo falhar responde 5xx para a Rebots
  reenviar; grava o lançamento de consumo; em erro grava código/mensagem e, se for bloqueio do
  emissor, `bloqueio_*`. Depois do 200 dispara a entrega.
- **Varredura** (`POST /api/receita-saude/processar`, segredo no header, n8n a cada hora):
  (1) cria recibos de pagamentos elegíveis que o gatilho não pegou (pagamentos registrados
  pelo agente do WhatsApp passam por SQL, sem o gatilho do app); (2) envia `fila` pendentes;
  (3) reenvia entregas pendentes (até 3 tentativas); (4) alerta o profissional por e-mail, uma
  vez por recibo, de `erro`, de `processando` há mais de 26 h e de entrega esgotada. Nunca
  reemite recibo sozinha: reenvio de erro corrigível é ação do profissional (botão).
- **Emissor:** ativar = checklist completo + aceite + `POST /issuers` (`enable`); trocar o CPF
  exige novo `issuer_code` (a documentação não permite alterar). Desativar chama `disable`.
  Trocar para Exportação não apaga nada: recibos em `fila` ficam parados.
- **Registro do callback e upload do certificado** são scripts de operação (`scripts/`), não
  tela: um callback por ambiente, o certificado é da PsiAgente.

### Telas

- **`/configuracoes/receita-saude`:** escolha do modo; no Rebots, checklist com passo a passo
  (CPF e CRP preenchidos, gov.br prata/ouro, cadastro no Carnê-Leão do ano, procuração no e-CAC
  para a PsiAgente com a opção "IRPF - Carnê Leão Web", verificação em duas etapas conferida),
  termo de autorização com aceite, botão **Ativar**, chave "emitir automaticamente", faixa de
  bloqueio com a ação corretiva quando houver. Ambiente de teste mostra faixa "SANDBOX: sem
  validade fiscal" em toda tela do recurso.
- **`/receita-saude`** (menu aparece no modo Rebots): cartão do mês (processamentos e valor a R$ 0,31 cada),
  meses anteriores, pendências (sem CPF, bloqueio, validação local), lista de recibos com status e ações (ver PDF, reenviar ao paciente, reemitir quando reenviável,
  cancelar com aviso de que conta como processamento e do prazo de 10 dias).
- **Admin:** tabela do mês por profissional (processamentos, valor) e o botão
  `liberado`.

- **Visibilidade:** a configuração só aparece em plano com Carnê-Leão; sem `liberado` mostra
  "solicite a liberação" em vez do checklist. As telas antigas (`/recibos`, o `Recibo`
  interno, `/carne-leao`) não mudam, além de a exportação não repetir o que a Rebots emitiu.
- **CRP:** a Rebots espera o registro no formato `CRP-UU/NNNNN`; o cadastro hoje é texto livre.
  O checklist normaliza e valida antes de enviar (divergência vira `ISSUE_ERROR_45`).

### Entrega em etapas

1. **Sandbox em produção, fechado:** deploy com `REBOTS_API_URL` do sandbox, `liberado` só para
   a conta de teste do dono; o callback do sandbox aponta para a rota publicada. Roda o smoke
   real e o ensaio completo (ativar, emitir, cancelar, entrega, consumo). Faixa "SANDBOX" em
   tudo e nada vai a paciente.
2. **Produção:** com os itens do dono e as respostas da Rebots (Pendências), troca a variável
   para a API de produção, registra o callback de produção, libera um profissional piloto e
   acompanha antes de abrir para os demais. Recibos de sandbox ficam marcados e fora do
   consumo.

### Testes

- Regras puras com `node --test` (elegibilidade, agrupamento, validação local, mapa de erros,
  consumo e virada de mês, entrega), como os demais `*.test.mjs`.
- Cliente da Rebots contra um servidor falso (token revogado, 409, 5xx, timeout).
- Callback com payloads reais do sandbox como fixtures (sem dado de cliente): repetido,
  sem token, recibo desconhecido, PDF que falha.
- Smoke contra o sandbox real, com CPFs e registro fictícios: ativa emissor, emite, cancela,
  confere o consumo, `DELETE /sandbox/reset`. O callback exige URL pública, então roda depois
  do deploy.

## Restrições

- Repositório público: nenhum CPF, CNPJ, e-mail, chave ou nome real em teste, fixture, doc ou
  PR; credenciais só em variáveis de ambiente (`REBOTS_API_URL`, `REBOTS_IDENTIFICADOR`,
  `REBOTS_MASTER_KEY`, token de callback por ambiente, segredo da varredura).
- Next.js desta versão tem mudanças incompatíveis: ler `web/node_modules/next/dist/docs/` antes
  de escrever rota ou ação.
- Datas e "hoje" sempre em Brasília (`hojeISO()`); consultas sem recorte de período paginam
  (`lerEmPaginas`).
- Convenções do repo: RLS por dono, migration aplicada pelos scripts em `scripts/`, um commit
  por preocupação.

## Pendências que não são de código

1. **Dono:** contrato em produção, liberação da rota de emissão (`AUTH_ERROR_009`), upload do
   certificado A1 do CNPJ da PsiAgente, URL de callback de produção, e ler a caixa postal do
   e-CAC da empresa com frequência (a pendência trava todos os profissionais).
2. **Rebots (por escrito):** (a) 255 é mesmo Psicólogo; (b) a procuração pode ser outorgada ao
   CNPJ da PsiAgente (o manual da Receita só descreve CPF do representante); (c) callback com
   erro conta como processamento; (d) o piso de 10 emissores no plano de até 24 h.
3. **Decidido pelo dono (2026-12-21):** o profissional paga sempre R$ 0,31 por processamento
   (emissão ou cancelamento), sem franquia. O pacote assinado com a Rebots é do dono e não
   aparece em nenhuma tela do profissional.
4. **Contador:** a emissão do mês em lote, no dia do pagamento ou depois, atende a regra do
   "recibo na data do pagamento".

## Escolhas deste desenho (minhas, para o dono conferir)

- Um recibo por (recebimento × paciente), não agrupado como o arquivo faz hoje.
- Emissão automática ligada por padrão ao ativar, com chave para desligar; sem ela, a tela
  oferece "Emitir" e "Emitir todos".
- E-mail e WhatsApp quando ambos existirem (como a NFS-e); a cópia ao profissional é um e-mail
  próprio, enviado sempre que o recibo é emitido, mesmo se o paciente não tiver e-mail.
- PDF guardado em coluna (como o PDF da NFS-e), não em arquivo.
- Consumo conta todo callback de produção; os com erro aparecem separados até a Rebots
  responder se cobra.
- Só a varredura reenvia entrega; reemissão de erro é sempre ação do profissional.
- Recurso liberado por profissional (`liberado`) para controlar o piso de emissores.

## O que fica para quem construir

Nomes finais de arquivos e colunas, o mecanismo exato da reserva de renovação do token, o
texto do termo e do passo a passo (revisados pelo dono), o formato da tabela do admin e o
workflow do n8n (seguir `scripts/n8n-nfse-reprocessar`).
