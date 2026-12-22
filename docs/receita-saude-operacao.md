# Receita Saúde automático (Rebots): guia de operação

Passo a passo para quem opera o sistema (o dono). Não traz nenhum segredo: onde há um valor secreto, aparece só o **nome** da variável ou um `<marcador>`. O desenho completo está em `docs/superpowers/specs/2026-12-21-receita-saude-rebots-design.md`.

## Como as peças se encaixam

- A **Rebots** emite os recibos no Receita Saúde em nome do profissional, usando o **certificado A1 do CNPJ da PsiAgente** (enviado uma vez) e a **procuração** que cada profissional dá à empresa no e-CAC.
- A resposta de cada emissão ou cancelamento volta depois, por **callback** (a Rebots chama o app). O app guarda o PDF e entrega ao paciente por e-mail e WhatsApp, com cópia ao profissional.
- A Rebots tem **dois ambientes**: **sandbox** (teste, sem validade fiscal; o endereço da API tem `sandbox.`) e **produção**. O app usa um por vez, conforme `REBOTS_API_URL`. Cada ambiente tem o seu callback e o seu token de callback.
- O consumo de sandbox nunca entra na conta do profissional, e nada de sandbox chega a paciente.

## 1. Contrato com a Rebots (o que pedir e perguntar)

Contratar a API em produção e obter: `identificador` e chave mestra (`master_key`) de produção, e a **liberação da rota de emissão** (hoje responde `AUTH_ERROR_009`). Guardar as respostas **por escrito** antes da etapa 2:

1. O código de ocupação **255** é mesmo **Psicólogo**? O OpenAPI (v2.0.0) lista 230 como Psicólogo e 255 como Nutricionista; a documentação v2.1 e o manual da Receita dizem 255 = Psicólogo. O app usa 255 e o sandbox aceita os dois, então só a Rebots decide.
2. A **procuração e-CAC** pode ser outorgada ao **CNPJ** da PsiAgente? O manual da Receita só descreve outorgado pessoa física (CPF do representante).
3. Um callback **com erro** conta como processamento (é cobrado)? Hoje o app mostra esses casos separados, mas os soma ao consumo até a resposta.
4. O **piso de 10 emissores** do plano de até 24 h: o que é cobrado (ou recusado) enquanto houver menos de 10 profissionais ativos? (É por isso que o recurso é liberado profissional a profissional.)
5. Quando a rota de emissão de produção será liberada (`AUTH_ERROR_009`).

Fora da Rebots: o **certificado A1 do CNPJ** da PsiAgente (arquivo `.pfx` ou `.p12` e a senha) e o **CNPJ** para constar no termo (ver "Pendências conhecidas").

## 2. Variáveis de ambiente

Só os nomes aqui; os valores o dono guarda no gerenciador de senhas. "App" = variável do app publicado, no **EasyPanel**; "terminal" = variável que o script lê na hora de rodar (PowerShell: `$env:NOME = "valor"`).

| Variável | Para quê | Onde | Observação |
| --- | --- | --- | --- |
| `REBOTS_API_URL` | Endereço da API da Rebots (termina em `/receita-saude/v2`). Define o ambiente. | app e terminal | Etapa 1: o do **sandbox** (tem `sandbox.` no endereço). Etapa 2: o de produção. Precisa ser `https://`. |
| `REBOTS_IDENTIFICADOR` | Identificador do cliente na Rebots. | app e terminal | Muda entre sandbox e produção. |
| `REBOTS_MASTER_KEY` | Chave mestra, usada só para pedir token. | app e terminal | Muda entre sandbox e produção. |
| `REBOTS_CALLBACK_TOKEN_SANDBOX` | Token que a Rebots (sandbox) manda no cabeçalho do callback. | app e terminal | Valor aleatório, **um por ambiente**. Tem de ser o mesmo valor no app e no registro. |
| `REBOTS_CALLBACK_TOKEN_PRODUCAO` | O mesmo, para produção. | app e terminal | Diferente do de sandbox: é o token que diz ao app de qual ambiente veio a chamada. |
| `RECEITA_SAUDE_CRON_SECRET` | Segredo da varredura horária (`x-cron-secret`). | app e terminal | Valor aleatório. O mesmo valor vai no workflow do n8n. |
| `APP_BASE_URL` | Endereço público do app (ex.: `https://<dominio-do-app>`). | terminal | Usado pelos scripts de `scripts/` e pelo workflow do n8n; o app publicado não lê. Precisa ser `https://` e público. |
| `REBOTS_CERT_SENHA` | Senha do certificado A1. | terminal | **Só na hora de enviar o certificado.** Não vai para o EasyPanel nem para arquivo. |

Os scripts também precisam de `NEXT_PUBLIC_SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` no terminal: guardam o token da Rebots no mesmo lugar do app (o token é **único**: pedir um novo derruba o que o app está usando). Nunca grave segredos em arquivo dentro do repositório.

Gerar um valor aleatório (um por token/segredo):

```
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## 3. Etapa 1: sandbox em produção, fechado

Ordem importa. Faça cada passo e só então o seguinte.

1. **Aplicar a migration antes do deploy do código.** O select compartilhado do Carnê-Leão já pede a coluna nova (`recibo_receita_saude`): código novo com banco antigo derruba `/carne-leao`, o arquivo manual e o envio automático.
   `node scripts/aplicar_migration.mjs supabase/migrations/20261221000001_receita_saude.sql` (usa `SUPABASE_DB_PASSWORD`). O próprio script confere que nenhuma tabela nova ficou sem RLS.
   > **ATENÇÃO: aplique SOMENTE por esse comando.** Nunca cole o SQL no painel do Supabase (nem em outro cliente SQL): o script roda tudo numa transação só, com `lock_timeout = 5s` e `statement_timeout = 30s`, e desiste em vez de travar tabelas em uso (a migration mexe em `Recebimento` e `RecebimentoSessao`, que o app usa o tempo todo). Colado num painel, o SQL rodaria **sem esses limites** e uma espera por trava pode parar o app inteiro. E aplique **antes do deploy** do código, nunca depois.
2. **Variáveis no EasyPanel** (sandbox): `REBOTS_API_URL`, `REBOTS_IDENTIFICADOR`, `REBOTS_MASTER_KEY`, `REBOTS_CALLBACK_TOKEN_SANDBOX` (gerar valor novo), `RECEITA_SAUDE_CRON_SECRET` (gerar valor novo). Anotar `REBOTS_CALLBACK_TOKEN_SANDBOX`: o passo 4 usa o mesmo valor.
3. **Deploy do app** (como nos demais).
4. **Registrar o callback do sandbox** (com as variáveis `REBOTS_*`, `REBOTS_CALLBACK_TOKEN_SANDBOX`, `APP_BASE_URL` e as duas do Supabase no terminal):
   `node scripts/receita-saude-registrar-callback.mjs sandbox`
   O script recusa se o ambiente pedido não for o de `REBOTS_API_URL`. Repetir o registro deve ser seguro (o script foi escrito para isso), mas o comportamento de `POST /endpoint` repetido ainda não foi confirmado na Rebots (a linha `CONFERIR (a)` do smoke só confirma que o corpo foi aceito). Se repetir, confira depois que o callback continua chegando.
5. **Criar o workflow do n8n** (varredura de hora em hora): com `N8N_BASE_URL`, `N8N_API_KEY`, `APP_BASE_URL` e `RECEITA_SAUDE_CRON_SECRET` no terminal,
   `node scripts/n8n-receita-saude-processar/01-workflow.mjs`
6. **Rodar o smoke** (dados fictícios, contra o sandbox real e o app publicado; no terminal: `REBOTS_API_URL` do sandbox, `REBOTS_IDENTIFICADOR`, `REBOTS_MASTER_KEY`, `APP_BASE_URL` e as duas do Supabase; ele recusa se a API não for a do sandbox):
   `node scripts/smoke_receita_saude_sandbox.mjs`
   Precisa terminar em `SMOKE OK`. Ele cria um usuário e um recibo de teste, emite, espera o callback, cancela, confere o consumo e **apaga o que criou** (inclusive faz o reset do sandbox). Rode **antes** do ensaio pela interface: o reset apaga também os emissores de sandbox criados pelas telas.
   Evite rodar na virada da hora: o recibo de teste fica cerca de 2 minutos em `processando` e a varredura horária pode tocá-lo.
   As linhas `CONFERIR` do final dizem se cada suposição se confirmou (formato do cadastro do callback, `enable` repetido do mesmo emissor, o select do Carnê-Leão no banco real, sandbox fora dos totais de produção, formato do reset). Qualquer uma que diga o contrário vira correção antes de seguir.
   **Pergunta em aberto (não é testável no smoke; levar à Rebots antes da etapa 2):** recibos já `emitido` sob o `issuer_code` **antigo**, depois de uma troca de CPF do profissional (o CPF de um emissor não muda: nasce um emissor novo, com outro `issuer_code`). O cancelamento desses recibos usa o código **novo**. Confirmar com a Rebots como cancelar um recibo emitido por um emissor que já foi substituído.
7. **Ensaio pela interface**, com a sua conta de teste marcada como `liberado` (em `/admin/receita-saude`): ativar o emissor, registrar o recebimento de um paciente fictício com documento "recibo", ver o recibo emitido (faixa "SANDBOX: sem validade fiscal"), cancelar, e conferir que **nada** chegou ao paciente nem ao profissional e que o consumo de produção continua zerado.

## 4. Etapa 2: produção

Só começa com as respostas da Rebots (seção 1) registradas, o termo revisado e o CNPJ preenchido (ver "Pendências conhecidas").

1. **Trocar as variáveis** no EasyPanel: `REBOTS_API_URL`, `REBOTS_IDENTIFICADOR` e `REBOTS_MASTER_KEY` passam a ser os de **produção**. Incluir `REBOTS_CALLBACK_TOKEN_PRODUCAO` (valor novo, diferente do de sandbox) e **manter** o de sandbox (o app aceita os dois tokens).
2. **Reiniciar/deploy** do app.
3. **Registrar o callback de produção** (variáveis de produção no terminal, com `REBOTS_CALLBACK_TOKEN_PRODUCAO`):
   `node scripts/receita-saude-registrar-callback.mjs producao`
4. **Enviar o certificado A1** da PsiAgente (só produção; o script recusa com a API de sandbox):
   `node scripts/receita-saude-enviar-certificado.mjs <caminho-do-certificado.pfx>` com `REBOTS_CERT_SENHA` no terminal. Guarde o `.pfx` fora da pasta do projeto. Quando o certificado vencer (erros `30`/`35`), envie o novo com o mesmo comando.
5. **Liberar um profissional piloto** em `/admin/receita-saude` e acompanhar os primeiros recibos antes de abrir para os demais.
6. **Cada emissor precisa ser ativado de novo.** O emissor ativado no sandbox conta como inativo em produção (`emissor_ambiente` diverge): a tela do profissional pede nova ativação, e a procuração e-CAC à PsiAgente precisa estar concedida antes (senão o recibo volta com o erro `31`).

## 5. Caixa postal e-CAC da empresa

A Receita pode deixar **mensagens de leitura obrigatória** na caixa postal do e-CAC do CNPJ da PsiAgente. Enquanto houver uma não lida, **todas** as emissões de **todos** os profissionais falham com o erro `32`. Entre no e-CAC da empresa (com o certificado do CNPJ ou um procurador) e leia a caixa postal **com frequência** (sugestão: toda semana, e sempre que o app avisar do erro `32`). Depois de ler, peça aos profissionais afetados para reenviar os recibos que ficaram em erro.

## 6. Rodar a varredura à mão

O n8n chama a varredura de hora em hora. Para chamar na hora (cria e envia recibos pendentes, reentrega os emitidos, alerta por e-mail; nunca reemite recibo em erro sozinha), com o segredo no cabeçalho:

```
curl -X POST "https://<dominio-do-app>/api/receita-saude/processar" -H "x-cron-secret: <valor de RECEITA_SAUDE_CRON_SECRET>"
```

No PowerShell: `Invoke-RestMethod -Method Post -Uri "https://<dominio-do-app>/api/receita-saude/processar" -Headers @{ "x-cron-secret" = "<valor de RECEITA_SAUDE_CRON_SECRET>" }`. A resposta é um resumo com `criados`, `enviados`, `entregues`, `alertas` e `esgotadas`. `401` = segredo errado.

## 7. Problemas comuns

O código aparece no recibo em erro (`ISSUE_ERROR_NN`). "Quem" é de quem é a ação. Os erros da **plataforma** (`30`, `32`, `35`) travam todos os profissionais: o app promete ao profissional que a equipe foi avisada e **avisa os administradores por e-mail**.

| Código | O que significa | Quem | O que fazer |
| --- | --- | --- | --- |
| `30` | Certificado A1 da PsiAgente expirou | PsiAgente | Enviar o certificado novo (seção 4, passo 4). |
| `31` | Procuração à PsiAgente não concedida ou vencida | Profissional | Conceder/renovar no e-CAC (opção "IRPF - Carnê Leão Web") e reenviar o recibo. |
| `32` | Mensagens de leitura obrigatória não lidas na caixa postal e-CAC da PsiAgente | PsiAgente | Ler a caixa postal (seção 5); depois reenviar. |
| `35` | Certificado A1 da PsiAgente corrompido | PsiAgente | Enviar o certificado de novo (seção 4, passo 4). |
| `39` | Verificação em duas etapas ativa na conta gov.br | Profissional | Desativar a verificação em duas etapas e reenviar. |
| `40` | Identificação do emitente não configurada no Carnê-Leão Web | Profissional | Completar o cadastro no Carnê-Leão Web e reenviar. |
| `42` | Receita Saúde não habilitado no Carnê-Leão Web | Profissional | Habilitar no Carnê-Leão Web e reenviar. |
| `43` | Nenhum registro profissional encontrado | Profissional | Cadastrar o CRP no Carnê-Leão Web e reenviar. |
| `44` | Registro de emitente não localizado no Carnê-Leão Web | Profissional | Conferir o cadastro completo e reenviar. |
| `45` | Registro profissional não confere com o do conselho | Profissional | Corrigir o CRP no cadastro (formato `CRP-UU/NNNNN`) e reenviar. |
| `46` | CPF do profissional inválido | Profissional | O CPF do emissor não pode ser alterado: ativar um novo emissor. |
| `50` / `51` | CPF do pagador / do paciente inexistente ou irregular | Profissional | Corrigir o CPF no cadastro e usar "Emitir de novo". |
| `52` | Prazo do ano-calendário do pagamento já encerrou | Profissional | Não dá mais para emitir este recibo. |
| `53`, `54`, `55`, `56` | Valor zero, ocupação recusada, data posterior a hoje, ocupação não vinculada | Rebots | Reenviar mais tarde; se repetir, falar com o suporte da Rebots (`54` e `56` podem indicar o problema do código 255 x 230). |
| `60` | Passou o prazo de 10 dias para cancelar | Profissional | Não dá mais para cancelar. |

Outros sintomas:

- **Callback não chega** (recibo fica "Em processamento"): conferir o registro (`receita-saude-registrar-callback.mjs`) e se o token no app é o mesmo usado no registro. O app responde `401` ao callback com token errado. A Rebots repete o callback por até 48 h; o app alerta recibo em processamento há mais de 26 h.
- **Recibo em erro com `AUTH_ERROR_009` ou 403 ao emitir**: a rota de emissão ainda não foi liberada pela Rebots para a conta (seção 1, item 5).
- **`AUTH_ERROR_004` no log**: o token da Rebots foi substituído por outro (um token novo revoga o anterior). O app renova sozinho uma vez; se repetir, confira se alguém está pedindo token fora do app (um script com outro armazém).
- **`RECEIPT_ERROR_023`**: a Rebots já tem aquele número de recibo; o resultado vem por callback e o app trata como "enviado".

## 8. Pendências conhecidas

- **CNPJ da PsiAgente no termo**: `CNPJ_DA_PSIAGENTE` em `web/lib/receita-saude/termo.js` ainda é um marcador (`[CNPJ a preencher pelo dono]`) e aparece na tela do profissional como o outorgado da procuração. Preencher **antes da etapa 2**.
- **Termo em rascunho**: o texto do termo de autorização e do passo a passo (`web/lib/receita-saude/termo.js`) é um rascunho e precisa ser revisado pelo dono antes da etapa 2.
- **`TERMO_VERSAO`** (`web/lib/receita-saude/constantes.js`): se o sentido do termo mudar, subir a versão; quem aceitou a anterior precisa aceitar de novo.
- **Respostas da Rebots** (seção 1): 255 = Psicólogo, procuração ao CNPJ, callback com erro cobrado ou não, piso de 10 emissores, liberação da rota de emissão.
- **Cancelar recibo após troca de CPF**: recibo `emitido` sob o `issuer_code` antigo é cancelado com o código novo; confirmar com a Rebots como fazer (ver seção 3, passo 6).
- **Download do PDF e rede do servidor**: o app só baixa PDF de `https`, recusa IP literal/privado e não segue redirecionamento, mas um **nome de domínio** que aponte (DNS) para um IP interno **não é bloqueado pelo app**. A mitigação é **restringir a saída de rede do servidor** (firewall do host/EasyPanel: sem acesso às redes internas e ao endereço de metadados da VPS a partir do contêiner do app).
- **Falha de escopo "plataforma" (`30`/`32`/`35`) cobrada ao profissional?** Decisão do dono, junto com a resposta da Rebots (seção 1, item 3): hoje o app soma ao consumo do profissional todo callback com erro (`sucesso: false`), inclusive o que falhou por problema da PsiAgente (certificado vencido, caixa postal e-CAC). Decidir se as falhas da plataforma devem ficar de fora da cobrança ao profissional (absorvidas pela PsiAgente).
- **Recibo cancelado mantém a marca do arquivo**: as linhas de um recibo `cancelado` continuam com `carne_leao_gerado_em` preenchido (foi a emissão que as marcou). O profissional escolhe: "Emitir de novo" (que ignora a marca de propósito) ou **exportar manualmente** pelo Carnê-Leão (antes, "Desmarcar" o pagamento). Já o recibo em **erro** nunca marca as linhas: se uma estiver marcada, foi o arquivo, e "Emitir de novo" e "Reenviar corrigido" recusam até desmarcar.
- **Fatos a confirmar no sandbox real** (linhas `CONFERIR` do smoke): corpo aceito por `POST /endpoint` (e o que ele faz quando repetido), `enable` repetido do mesmo emissor, o select do Carnê-Leão com o recibo embutido, sandbox fora dos totais de produção, formato do `DELETE /sandbox/reset`.
