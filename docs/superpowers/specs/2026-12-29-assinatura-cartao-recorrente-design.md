# Assinatura do PsiAgente: cartão cobrando sozinho todo mês

**Status:** aguardando aprovação.

## Intenção

O profissional paga o PsiAgente (planos Psi Gestão, Gestão + Marketing e Marketing). Hoje a
assinatura é criada no Asaas com `billingType: "UNDEFINED"`: o checkout hospedado deixa
escolher boleto, cartão ou Pix, mas cada mês gera uma fatura nova que o profissional paga de
novo, mesmo no cartão. O pedido do dono: **cartão que cobra sozinho todo mês**, mantendo o
boleto como alternativa.

## Objetivos

- Pagar no cartão uma vez e ser cobrado automaticamente nos ciclos seguintes.
- Nenhum dado de cartão passa pelo nosso servidor (sem escopo PCI).
- Reaproveitar o que já existe: planos (`web/lib/planos.js`), `Usuarios.plano*`,
  `assinatura_status`, `EventoAssinatura`, carência de 5 dias, job diário, liberação de teste.
- Boleto/Pix continua disponível como fatura mensal.

## Não-objetivos

- Formulário de cartão próprio no app (caminho B, descartado agora; dá para migrar depois).
- Troca de cartão dentro do app, cobrança anual, nota fiscal da mensalidade.
- Migração de assinantes atuais (a decidir se há algum pagante em produção; ver "Verificado no sandbox").

## Constraints (da documentação do Asaas)

- Checkout hospedado recorrente: `POST /v3/checkouts` com `billingTypes: ["CREDIT_CARD"]`,
  `chargeTypes: ["RECURRENT"]`, `subscription{cycle, nextDueDate}`, `items`, `callback`.
  Após o pagamento o Asaas cria a assinatura e cobra os ciclos seguintes.
- O payload de `CHECKOUT_PAID` traz `checkout.id` e `checkout.customer`; **não** traz o id da
  assinatura nem garante `externalReference`.
- Não enviar `customer` e `customerData` juntos. O checkout não é reutilizável (expira em 10 a
  1440 min) e não confirma pagamento: só o webhook confirma.
- Alterar valor de assinatura de cartão (troca de plano) exige a **tokenização habilitada** na
  conta Asaas (gerente de conta).
- Documentação divergente em pontos práticos (ver "Verificado no sandbox"): precisa de teste real.

## Approaches

- **A, checkout hospedado recorrente (escolhido pelo dono).** Pequena mudança, sem PCI. Contra:
  visual preso à página do Asaas.
- **B, formulário de cartão no app + tokenização.** Controle total da experiência. Contra:
  dados de cartão no nosso servidor, mais código, tokenização também exigida.
- **Manter UNDEFINED.** Descartado: é justamente o que não cobra sozinho.

## Desenho

**Escolha do meio de pagamento em `/assinatura`.** Cada plano pago oferece dois botões
(proposta minha): "Cartão, cobrança automática" e "Boleto ou Pix, fatura todo mês". O segundo é
o fluxo atual, sem mudança.

**Cartão.** Nova action cria o checkout recorrente **sem enviar `customer` nem
`customerData`** (a página hospedada coleta e-mail, nome, CPF, telefone e endereço do pagador e
cria o cliente no Asaas ao pagar), guarda o plano escolhido em `asaas_checkout_plano` e o id do
checkout em `asaas_checkout_id` (sem tocar em `plano_pretendido`, que pode guardar um downgrade
agendado) e redireciona para o `link`. O CPF cadastrado não é exigido nesse caminho.

**Webhook (`/api/asaas/webhook`).** Eventos com assinatura já gravada mapeiam por
`asaas_subscription_id`. Para a primeira cobrança, o webhook localiza o usuário pelo
`checkoutSession` do `payment`/`subscription` (= `asaas_checkout_id`, id único do nosso
checkout), grava `asaas_subscription_id` e `asaas_customer_id`, ativa o plano de
`asaas_checkout_plano` e limpa `asaas_checkout_id`/`asaas_checkout_plano`. Pagamento cujo
`checkoutSession` não casa com ninguém é registrado e ignorado.
`CHECKOUT_EXPIRED`/`CHECKOUT_CANCELED` limpam só o checkout (e a intenção do cartão), para
permitir nova tentativa.

**Troca de plano e cancelamento** seguem como estão (`PUT`/`DELETE` em `/subscriptions`), desde
que a tokenização esteja habilitada para assinaturas de cartão.

**Cartão recusado em ciclo futuro.** O Asaas gera cobrança vencida; cai no `PAYMENT_OVERDUE`
existente, carência de 5 dias e rebaixa para o Grátis. Mostrar na tela o meio de pagamento da
assinatura atual.

## Verificado no sandbox (API real, 2026-12-30)

1. `imageBase64` NÃO é obrigatório em `items`.
2. `subscription.nextDueDate` é obrigatório; aceita `YYYY-MM-DD` e `YYYY-MM-DD HH:mm:ss`; com a
   data de hoje (Brasília) a primeira cobrança sai na hora do checkout.
3. `POST /checkouts` sem `customer` e sem `customerData` é aceito. `customer` de um cliente só
   com nome+CPF é rejeitado (400: exige e-mail, telefone, endereço, número, CEP, bairro,
   cidade); `customerData` incompleto também.
4. `externalReference` do checkout NÃO é propagada para a assinatura nem para as cobranças.
5. Depois de pago, a assinatura e a cobrança criadas trazem `checkoutSession` = id do nosso
   checkout; `GET /checkouts/{id}` devolve 404. O cliente Asaas só nasce no pagamento.
   (O campo `checkoutSession` nos payloads de webhook é inferido dos objetos da API:
   confirmar na primeira entrega real.)
6. Sandbox existe e foi usado.

Ainda em aberto: tokenização habilitada na conta de produção (pedir ao gerente); assinantes
pagantes hoje, que ficam no modelo antigo.

## Deixado ao construtor

Nome exato das colunas e migration; textos da tela; teste automatizado do webhook com eventos
sintéticos (padrão já usado no item 11); verificação ponta a ponta com cobrança real de valor
mínimo cancelada em seguida, se não houver sandbox.
