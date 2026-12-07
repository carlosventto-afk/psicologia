-- Fecha agent_buffer_mensagens, o buffer de debounce do agente de WhatsApp
-- (criada em 20260902000001_add_whatsapp_buffer_mensagens.sql sem o lockdown).
--
-- Mesmo problema ja corrigido em 20260727000004_lockdown_agent_tables.sql,
-- 20260824000002_lockdown_n8n_chat_histories.sql e 20260901000002_lockdown_leads_cfp.sql:
-- este projeto Supabase concede grant total (select/insert/update/delete/truncate)
-- a anon/authenticated em toda tabela nova de "public", e o PostgREST expoe
-- automaticamente qualquer tabela nova. Sem RLS, quem tivesse a chave anon
-- (publica, vai no navegador) lia, escrevia e apagava o buffer, que guarda por
-- alguns segundos o texto das mensagens de WhatsApp dos profissionais.
--
-- Padrao das outras: revoke dos grants + RLS ligada sem nenhuma policy (nega tudo
-- para anon/authenticated). O n8n acessa direto no Postgres (nao pela API) com um
-- papel que ignora RLS (postgres, dono da tabela, ou service_role), entao o
-- debounce do agente continua funcionando. Sem sequence a revogar: a chave e
-- whatsapp_number (text).

revoke all on public.agent_buffer_mensagens from anon, authenticated;

alter table public.agent_buffer_mensagens enable row level security;
