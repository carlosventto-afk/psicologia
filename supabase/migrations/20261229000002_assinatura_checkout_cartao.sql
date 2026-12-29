-- supabase/migrations/20261229000002_assinatura_checkout_cartao.sql

alter table "Usuarios"
  add column asaas_checkout_id text,
  add column assinatura_forma_pagamento text check (assinatura_forma_pagamento in ('CREDIT_CARD', 'BOLETO', 'PIX', 'UNDEFINED'));

-- Sem grant de UPDATE a "authenticated" nestas colunas: o grant de UPDATE em
-- "Usuarios" e' por coluna (ver 20260827000001), entao as novas colunas ja
-- nascem sem permissao. So o service_role (webhook, checkout) escreve nelas.
