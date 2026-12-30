-- supabase/migrations/20261229000002_assinatura_checkout_cartao.sql

alter table "Usuarios"
  add column asaas_checkout_id text,
  add column asaas_checkout_plano text check (asaas_checkout_plano in ('gestao', 'gestao_marketing', 'marketing')),
  add column assinatura_forma_pagamento text check (assinatura_forma_pagamento in ('CREDIT_CARD', 'BOLETO', 'PIX', 'UNDEFINED'));

-- UPDATE: o grant de UPDATE em "Usuarios" e' por coluna (ver 20260827000001),
-- entao as novas colunas ja nascem sem permissao de UPDATE para "authenticated".
-- So o service_role (webhook, checkout) escreve nelas depois do cadastro.
--
-- INSERT: o grant de INSERT de "authenticated" cobre todas as colunas, entao as
-- novas colunas ficariam gravaveis no cadastro. O trigger abaixo (mesma funcao de
-- 20261208000001, com as tres colunas novas) recusa valores nelas quando quem
-- insere e' a propria sessao (anon/authenticated) e nao e' admin.
create or replace function public.usuarios_protege_cadastro()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('anon', 'authenticated') and not public.is_admin() then
    if new.role is distinct from 'psicologo'
      or coalesce(new.plano, 'gratis') <> 'gratis'
      or new.plano_pago is not null
      or new.plano_pretendido is not null
      or new.plano_pretendido_a_partir_de is not null
      or new.assinatura_status is not null
      or new.assinatura_vencida_em is not null
      or new.asaas_customer_id is not null
      or new.asaas_subscription_id is not null
      or new.asaas_checkout_id is not null
      or new.asaas_checkout_plano is not null
      or new.assinatura_forma_pagamento is not null
      or new.teste_plano is not null
      or new.teste_expira_em is not null
      or new.teste_aviso_enviado_em is not null
      or new.plano_teste_expira_em is not null
      or coalesce(new.crp_conferido, false)
      or coalesce(new.criador_conteudo, false)
      or coalesce(new.whatsapp_verified, false)
    then
      raise exception 'Cadastro com campos reservados.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
