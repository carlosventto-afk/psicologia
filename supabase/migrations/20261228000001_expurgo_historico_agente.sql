-- Retencao do historico do agente de WhatsApp (LGPD, minimizacao e guarda).
--
-- * n8n_chat_histories (conversas do agente): 30 dias.
-- * agent_audit_log (parametros e resultado das chamadas): 90 dias.
--
-- n8n_chat_histories nao tinha data. O n8n insere so session_id e message, entao
-- o default now() preenche sozinho. As linhas que ja existiam recebem a data
-- desta migration e expiram 30 dias depois dela.
--
-- O agendamento fica no proprio banco (pg_cron): sem deploy, sem variavel de
-- ambiente e funciona mesmo com o app fora do ar. Roda todo dia as 03:00 de
-- Brasilia (06:00 UTC). Cada execucao fica em cron.job_run_details.

create extension if not exists pg_cron;

alter table public.n8n_chat_histories
  add column if not exists criado_em timestamptz not null default now();

create index if not exists n8n_chat_histories_criado_em_idx
  on public.n8n_chat_histories (criado_em);

create or replace function public.expurgar_historico_agente(
  p_dias_chat int default 30,
  p_dias_auditoria int default 90
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_chat int;
  v_auditoria int;
begin
  delete from public.n8n_chat_histories
  where criado_em < now() - make_interval(days => p_dias_chat);
  get diagnostics v_chat = row_count;

  delete from public.agent_audit_log
  where criado_em < now() - make_interval(days => p_dias_auditoria);
  get diagnostics v_auditoria = row_count;

  return jsonb_build_object('chat', v_chat, 'auditoria', v_auditoria);
end;
$$;

revoke all on function public.expurgar_historico_agente(int, int) from public, anon, authenticated;
grant execute on function public.expurgar_historico_agente(int, int) to service_role;

-- Mesmo nome atualiza o job em vez de duplicar.
select cron.schedule(
  'expurgo-historico-agente',
  '0 6 * * *',
  $cron$select public.expurgar_historico_agente()$cron$
);
