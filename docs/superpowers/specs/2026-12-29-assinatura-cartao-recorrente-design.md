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
- Migração de assinantes atuais (a decidir se há algum pagante em produção; ver "A verificar").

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
- Documentação divergente em pontos práticos (ver "A verificar"): precisa de teste real.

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

**Cartão.** Nova action cria (ou reaproveita) o cliente no Asaas, cria o checkout recorrente
usando `customer` (id existente), guarda `plano_pretendido = <plano>` e o id do checkout em
coluna nova `asaas_checkout_id`, e redireciona para o `link`. O CPF continua exigido antes,
como hoje.

**Webhook (`/api/asaas/webhook`).** Os eventos de assinatura e cobrança continuam mapeando por
`asaas_subscription_id`. Para a primeira cobrança, onde esse id ainda não está salvo, o webhook
localiza o usuário por `payment.customer = asaas_customer_id` (ou `checkout.id =
asaas_checkout_id`) e grava o `asaas_subscription_id` vindo de `payment.subscription` /
`SUBSCRIPTION_CREATED`. Depois disso o fluxo existente (confirmado, atrasado, carência) vale
sem alteração. `CHECKOUT_EXPIRED`/`CHECKOUT_CANCELED` limpam `asaas_checkout_id` e a pendência,
para permitir nova tentativa.

**Troca de plano e cancelamento** seguem como estão (`PUT`/`DELETE` em `/subscriptions`), desde
que a tokenização esteja habilitada para assinaturas de cartão.

**Cartão recusado em ciclo futuro.** O Asaas gera cobrança vencida; cai no `PAYMENT_OVERDUE`
existente, carência de 5 dias e rebaixa para o Grátis. Mostrar na tela o meio de pagamento da
assinatura atual.

## A verificar antes de codar (sandbox ou chamada real)

1. `imageBase64` é obrigatório em `items`?
2. Formato de `nextDueDate`: data ou data e hora?
3. `customer` é aceito no `POST /v3/checkouts`?
4. Qual evento/campo liga a assinatura criada ao cliente/checkout?
5. A conta Asaas tem sandbox? Qual `ASAAS_API_URL` está em uso?
6. Tokenização habilitada na conta de produção? (pedir ao gerente)
7. Há assinantes pagantes hoje, que ficam no modelo antigo?

## Deixado ao construtor

Nome exato das colunas e migration; textos da tela; teste automatizado do webhook com eventos
sintéticos (padrão já usado no item 11); verificação ponta a ponta com cobrança real de valor
mínimo cancelada em seguida, se não houver sandbox.
