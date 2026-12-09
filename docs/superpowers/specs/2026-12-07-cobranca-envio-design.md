# Envio da cobrança por e-mail e atalho para o WhatsApp

## Intenção

Hoje a cobrança vira uma mensagem pronta (tela da cobrança e relatório em aberto), mas o
profissional precisa copiar o texto e colar numa conversa, uma cobrança por vez. O pedido é
enviar essa mesma mensagem direto do sistema para o e-mail de quem paga, uma a uma ou todas
as do mês de uma vez. É a "v2" que o desenho das cobranças (`2026-11-07-cobrancas-design.md`)
deixou de fora.

## Objetivos

- Botão **Enviar por e-mail** na tela da cobrança (cobrança aberta): mostra para quem vai,
  envia o texto que está na caixa de mensagem (editável, como hoje) e registra o envio.
- Tela **Enviar cobranças** (`/cobrancas/enviar`), aberta por um botão na lista de cobranças
  que leva os filtros de mês e paciente, como o relatório em aberto: lista as cobranças em
  aberto, diz quem está sem e-mail e quem já recebeu, e envia as marcadas depois de uma
  confirmação, com andamento e resultado por cobrança.
- Botão **Abrir no WhatsApp** (tela da cobrança e linhas da tela de envio): abre a conversa de
  quem paga com a mensagem já escrita. O profissional aperta enviar. Não há envio automático
  por WhatsApp.
- Cada envio por e-mail fica registrado (quando, para quem, deu certo ou não, e o erro).
- Corrigir o remetente do e-mail da nota fiscal (ver "Defeito encontrado").

## Não-objetivos

- Envio automático ao gerar a cobrança, lembretes e cobrança recorrente por e-mail.
- Anexos (PDF, relatório) e modelos de e-mail com logotipo.
- Acompanhar entrega, abertura ou devolução do e-mail (exigiria os webhooks do provedor).
- Envio de e-mail para cobrança recebida ou cancelada.
- Envio de WhatsApp pelo servidor. O projeto já usa a Evolution API (agente, entrega da
  nota), mas cobrança em lote por número não oficial aumenta o risco de bloqueio do número;
  fica como decisão futura, não como parte deste trabalho (escolha minha).
- Cadastro em massa de e-mails. O sistema só mostra quem falta e leva à edição.

## Contexto encontrado

- O app já envia e-mail pelo Resend (`web/lib/email/resend.js`, remetente fixo
  `PsiAgente <no-reply@psiagente.com.br>`); o domínio está verificado e o limite de
  requisições é 10 por segundo. Os cabeçalhos não mostram cota diária (sinal de plano
  pago; confirmar no painel).
- Esse módulo enfileira toda falha em `EmailFalhado` para reenvio automático. Para cobrança
  isso é indesejável (reenviaria depois de a cobrança ser paga), então o envio novo não usa a
  fila.
- `Paciente.email`, `Paciente.telefone`, `ResponsavelFinanceiro.email` e
  `ResponsavelFinanceiro.telefone` existem e têm campo nos formulários de edição. Em
  produção (dez/2026) menos de 5% dos pacientes tinham e-mail e nenhum responsável
  financeiro tinha; nas cobranças em aberto, mais da metade tinha telefone de quem paga e
  nenhuma tinha e-mail. Por isso o botão do WhatsApp vale a pena junto, e a tela de envio
  precisa tornar o "sem e-mail" fácil de resolver.
- O link de completar cadastro (`GerarLinkCadastroBotao`) já deixa o próprio paciente
  informar o e-mail.
- A mensagem vem de `textoDeCobranca` (`web/lib/cobranca.js`); os dados em lote vêm de
  `listarCobrancasParaRelatorio` (`web/lib/data/cobrancas.js`), que já traz texto, chave PIX,
  filtros e paginação.
- A policy de leitura de `Cobranca` deixa o admin ver cobranças de outros usuários; toda
  ação de envio confere `owner = usuário logado`, como as funções SQL das cobranças.

## Defeito encontrado

`web/lib/email.js` (`sendEmail`, usado pela entrega da NFS-e ao tomador) exige a variável
`RESEND_FROM_EMAIL`, que não existe no app em produção: todo envio de nota por e-mail
falha. Ninguém foi afetado porque nenhuma nota emitida tinha e-mail do tomador. Correção:
remetente padrão no código, o mesmo do envio novo, e variável opcional para sobrescrever.
Efeito colateral a aprovar: a partir daí a nota autorizada passa a ser enviada por e-mail a
quem tem e-mail cadastrado, como o desenho da NFS-e previa.

## Decisões do usuário

1. Forma B: botão em cada cobrança mais "Enviar todas" com lista para confirmar.
2. Incluir o botão do WhatsApp (leitura minha da resposta "Sim. B").
3. Sem objeção ao comportamento descrito na conversa (destinatário, remetente, texto,
   registro, sem reenvio automático, cadastro dos e-mails); os detalhes do desenho técnico
   abaixo são escolhas minhas, marcadas para conferência.

## Desenho técnico

**Quem recebe.** O e-mail do responsável financeiro da cobrança. Sem ele, o e-mail do
paciente, só quando o paciente é o próprio pagador (`paciente_vinculado` igual ao paciente
da cobrança) e a cobrança não é conjunta. Caso contrário, "sem e-mail". Função pura
`destinatarioDaCobranca(cobranca)` devolve `{ email, motivo }`. Mesma regra para o telefone
do WhatsApp (`normalizarTelefoneWhatsapp`).

**Remetente.** `"<Nome> via PsiAgente" <no-reply@psiagente.com.br>`, com `reply_to` no e-mail
de atendimento do consultório do paciente, ou no e-mail da conta quando não houver. O nome é
saneado (sem aspas, sinais de maior e menor, vírgula, ponto e vírgula nem quebra de linha)
para não quebrar nem injetar cabeçalho.

**Mensagem.** Assunto "Pagamento em aberto - <Nome>" (sem citar psicologia ou terapia).
Corpo: o texto da mensagem, escapado, com quebras de linha e o negrito do WhatsApp
(`*x*`) em `<strong>`; parte em texto puro sem os asteriscos; rodapé curto dizendo quem
enviou e que a resposta chega ao profissional. Na tela da cobrança vale o texto da caixa
(limite de 3000 caracteres, não vazio); na tela de envio, o texto padrão gerado no servidor.

**Ação `enviarCobrancaPorEmail(cobrancaId, texto?)`** (`web/lib/actions/cobrancas.js`):
1. exige usuário logado, dono da cobrança, cobrança `aberta` com sessão ativa;
2. resolve o destinatário e valida o formato do e-mail;
3. recusa se já houve envio com sucesso dessa cobrança nos últimos 60 segundos;
4. monta e envia pela função nova `enviarEmailCobranca` (sem a fila `EmailFalhado`; repete uma
   vez, após 1 segundo, se o provedor responder 429);
5. grava a linha em `CobrancaEnvio` (enviado ou falhou, com o erro) e revalida
   `/cobrancas/[id]` e `/cobrancas/enviar`;
6. devolve `{ ok, para }` ou `{ error }` com mensagem em português (sem e-mail, endereço
   inválido, tente de novo).

**Registro.** Tabela `CobrancaEnvio` (migration nova): `id`, `created_at`, `owner` (default
`auth.uid()`), `cobranca` (referência), `canal` (só `email` por enquanto), `destinatario`,
`situacao` (`enviado` ou `falhou`), `erro`. RLS no padrão de `Cobranca`: leitura do dono (ou
admin), inserção do dono com a cobrança sendo dele, sem atualização nem exclusão. Índice por
`(cobranca, created_at desc)`.

**Tela de envio.** Server Component com a mesma consulta do relatório mais e-mail, telefone e
último envio. Cabeçalho com contagem (prontas, sem e-mail, já enviadas). Linhas com caixa
de marcar (marcadas por padrão as que têm e-mail e nunca foram enviadas), nome, valor,
destinatário ou "sem e-mail" com link para a edição certa (`/pacientes/[id]/editar` ou
`/responsaveis-financeiros/[id]/editar`), "enviado em dd/mm hh:mm", ver mensagem e link do
WhatsApp. Um componente de cliente faz o envio: botão "Enviar N e-mails", confirmação na
própria tela, depois uma chamada da ação por cobrança, em sequência, mostrando "Enviando 12
de 66", com "Parar", e no fim o resumo com as falhas e "Tentar de novo as que falharam". A
sequência uma a uma respeita o limite do provedor e evita tempo esgotado de uma chamada
longa.

**Tela da cobrança.** Ao lado de "Copiar texto": "Enviar por e-mail" (mostra "Para:
endereço" ou o aviso de falta com link para cadastrar) e "Abrir no WhatsApp". Abaixo, o
histórico de envios da cobrança. Depois de enviar, o botão passa a "Enviar de novo".

**WhatsApp.** `https://wa.me/<número>?text=<texto codificado>`, em nova aba, usando o texto
atual da caixa. Não é registrado como envio (não há como saber).

**Remetente da nota fiscal.** O módulo de envio compartilha a constante do remetente
padrão; `RESEND_FROM_EMAIL` continua valendo se existir.

**Testes.** Unitários para: destinatário e telefone, saneamento do remetente, montagem do
HTML e do texto, mensagem de erro, chamada ao provedor com `fetch` injetado (sucesso, 429,
erro, sem fila), limite de 3000 caracteres e padrão do remetente da nota. Smoke com
Playwright contra o preview, com um servidor falso no lugar da API do Resend (endereço
configurável por variável de ambiente, padrão o real): confere remetente, resposta-para,
assunto, corpo, registro, sem e-mail, já enviado, falha e o lote. Ensaio da migration em
transação desfeita. Depois do deploy, um envio real para o endereço de teste do provedor com
conta descartável.

## Riscos e pontos em aberto

- Dois cliques simultâneos em abas diferentes podem enviar duas vezes (só o botão
  desabilitado e a trava de 60 segundos protegem).
- Sem acompanhamento de entrega: "enviado" quer dizer "aceito pelo provedor".
- Cota do plano do provedor não confirmada.
- Texto editado na tela da cobrança é enviado como está; o limite de tamanho é a única
  trava (o destinatário vem sempre do cadastro).
- A mensagem contém nome e valor de atendimento: o assunto é neutro de propósito, mas o
  corpo identifica o profissional.
