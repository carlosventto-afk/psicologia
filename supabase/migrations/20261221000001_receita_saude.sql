-- Receita Saude automatico via Rebots (spec 2026-12-21-receita-saude-rebots-design.md).
--
-- Tabelas:
--   ReceitaSaudeEmissor        1 por profissional: modo (exportacao | rebots), checklist,
--                              aceite, emissor na Rebots e ultimo bloqueio.
--   ReciboReceitaSaude         1 por recibo; o "id" e o receipt_id enviado a Rebots (unico
--                              para sempre, nunca reaproveitado).
--   ReceitaSaudeProcessamento  lancamento de consumo (1 por callback recebido).
--   ReceitaSaudeToken          token atual da API da Rebots, 1 linha por ambiente.
-- Coluna: "RecebimentoSessao".recibo_receita_saude (quais linhas de pagamento o recibo cobre).
--
-- Acesso: o profissional so le (owner = auth.uid() ou admin). Toda escrita passa por
-- codigo de servidor com a chave de servico (que ignora RLS e grants): nenhuma policy de
-- escrita e os grants de escrita de anon/authenticated sao revogados (o Supabase concede
-- tudo a eles em tabela nova). "ReceitaSaudeToken" guarda segredo: RLS ligada, sem policy
-- e sem grant nenhum (deny-all, como as tabelas do agente).
--
-- Gatilhos: recusam excluir ou mudar a data de um recebimento (e excluir ou mudar o valor
-- ou o recebimento de uma linha) que tenha recibo 'processando', 'emitido' ou 'cancelando'.
-- Sao dois conjuntos porque excluirRecebimento (web/lib/actions/recebimentos.js) apaga as
-- linhas de RecebimentoSessao ANTES do Recebimento. Toda mensagem comeca com 'RECIBO: '.
--
-- Migration re-executavel (if not exists, drop ... if exists, create or replace).

-- ============================================================
-- Emissor (1 por profissional)
-- ============================================================
create table if not exists "ReceitaSaudeEmissor" (
  owner uuid primary key references auth.users(id),
  modo text not null default 'exportacao' check (modo in ('exportacao', 'rebots')),
  emissao_automatica boolean not null default true,
  -- Controlado so pelo admin: quem pode usar o recurso (e o piso de emissores da Rebots).
  liberado boolean not null default false,
  issuer_code text,
  -- Trocar o CPF exige novo issuer_code (a documentacao da Rebots nao deixa alterar).
  issuer_versao integer not null default 1,
  -- Ambiente em que o emissor foi ativado; se diferir do ambiente atual da API, o emissor
  -- conta como inativo e pede nova ativacao.
  emissor_ambiente text check (emissor_ambiente in ('sandbox', 'producao')),
  cpf_emissor text,
  registro_emissor text,
  occupation_code integer not null default 255,
  aceite_em timestamptz,
  aceite_versao text,
  procuracao_declarada_em timestamptz,
  duas_etapas_conferida_em timestamptz,
  emissor_ativo_em timestamptz,
  -- Marco: so entram recibos de recebimentos a partir desta data.
  ativado_em timestamptz,
  -- Ultimo erro que impede qualquer emissao (procuracao, duas etapas, cadastro).
  bloqueio_codigo text,
  bloqueio_mensagem text,
  bloqueio_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- O callback acha o recibo por receipt_id + issuer_code: o codigo nao pode se repetir.
create unique index if not exists "ReceitaSaudeEmissor_issuer_code_key"
  on "ReceitaSaudeEmissor" (issuer_code)
  where issuer_code is not null;

-- ============================================================
-- Recibo (o id identity e o receipt_id)
-- ============================================================
create table if not exists "ReciboReceitaSaude" (
  id bigint generated always as identity primary key,
  owner uuid not null references auth.users(id),
  -- on delete set null: o recibo cancelado/em erro fica como historico quando o
  -- recebimento e excluido (com recibo ativo o gatilho abaixo nem deixa excluir).
  recebimento bigint references "Recebimento"(id) on delete set null,
  -- Beneficiario (paciente).
  paciente bigint not null references "Paciente"(id),
  cpf_pagador text,
  cpf_beneficiario text,
  -- Contato de quem paga, fotografado na criacao (a entrega nao depende do cadastro atual).
  pagador_nome text,
  pagador_email text,
  pagador_telefone text,
  valor numeric(12, 2),
  data_pagamento date,
  descricao text,
  -- Nunca nulo: sandbox jamais pode ser tratado como producao (nem o contrario).
  ambiente text not null check (ambiente in ('sandbox', 'producao')),
  status text not null default 'fila'
    check (status in ('fila', 'processando', 'emitido', 'erro', 'cancelando', 'cancelado')),
  chave text,
  pdf_base64 text,
  erro_codigo text,
  erro_mensagem text,
  -- Erro que permite reenviar com o mesmo receipt_id (o recibo continua ocupando o lugar).
  erro_reenviavel boolean not null default false,
  -- Falha de cancelamento ou de entrega.
  ultimo_erro text,
  tentativas_envio integer not null default 0,
  tentativas_cancelamento integer not null default 0,
  emitido_em timestamptz,
  cancelado_em timestamptz,
  motivo_cancelamento text,
  enviada_email_em timestamptz,
  enviada_whatsapp_em timestamptz,
  copia_profissional_em timestamptz,
  tentativas_entrega integer not null default 0,
  alertada_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- No maximo um recibo "ocupando o lugar" por (recebimento, paciente): fila, processando,
-- emitido, cancelando, ou erro reenviavel (esse e reaproveitado, com o mesmo receipt_id).
-- Erro definitivo e cancelado liberam o lugar: "Emitir de novo" cria OUTRO recibo.
create unique index if not exists recibo_ocupa_lugar
  on "ReciboReceitaSaude" (recebimento, paciente)
  where status in ('fila', 'processando', 'emitido', 'cancelando')
     or (status = 'erro' and erro_reenviavel);

-- Os gatilhos de "Recebimento" consultam por recebimento (o indice acima e parcial).
create index if not exists "ReciboReceitaSaude_recebimento_idx"
  on "ReciboReceitaSaude" (recebimento);
create index if not exists "ReciboReceitaSaude_owner_status_idx"
  on "ReciboReceitaSaude" (owner, status);

-- ============================================================
-- Lancamento de consumo (1 por callback recebido)
-- ============================================================
-- Unico por (recibo, acao, tentativa): o callback repetido da mesma tentativa nao conta
-- duas vezes; uma nova tentativa depois de corrigir um erro conta de novo. Por isso as
-- tres colunas sao NOT NULL (com nulo o unique nao diferencia nada).
create table if not exists "ReceitaSaudeProcessamento" (
  id bigint generated always as identity primary key,
  owner uuid not null references auth.users(id),
  recibo bigint not null references "ReciboReceitaSaude"(id),
  acao text not null check (acao in ('issue', 'cancel')),
  tentativa integer not null,
  sucesso boolean not null,
  ambiente text not null check (ambiente in ('sandbox', 'producao')),
  ocorrido_em timestamptz not null default now(),
  unique (recibo, acao, tentativa)
);

create index if not exists "ReceitaSaudeProcessamento_owner_ocorrido_idx"
  on "ReceitaSaudeProcessamento" (owner, ocorrido_em);

-- ============================================================
-- Token da API da Rebots (um token novo revoga o anterior)
-- ============================================================
create table if not exists "ReceitaSaudeToken" (
  ambiente text primary key check (ambiente in ('sandbox', 'producao')),
  token text,
  obtido_em timestamptz,
  -- Reserva de renovacao: quem perde a reserva espera e le de novo.
  renovando_ate timestamptz
);

-- ============================================================
-- Linhas de pagamento cobertas pelo recibo
-- ============================================================
alter table "RecebimentoSessao"
  add column if not exists recibo_receita_saude bigint references "ReciboReceitaSaude"(id);

create index if not exists "RecebimentoSessao_recibo_receita_saude_idx"
  on "RecebimentoSessao" (recibo_receita_saude)
  where recibo_receita_saude is not null;

-- ============================================================
-- RLS e grants: o profissional so le; ninguem de fora le o token
-- ============================================================
alter table "ReceitaSaudeEmissor" enable row level security;
alter table "ReciboReceitaSaude" enable row level security;
alter table "ReceitaSaudeProcessamento" enable row level security;
alter table "ReceitaSaudeToken" enable row level security;

drop policy if exists "receitasaudeemissor_select_own" on "ReceitaSaudeEmissor";
create policy "receitasaudeemissor_select_own" on "ReceitaSaudeEmissor"
  for select using (owner = auth.uid() or public.is_admin());

drop policy if exists "reciboreceitasaude_select_own" on "ReciboReceitaSaude";
create policy "reciboreceitasaude_select_own" on "ReciboReceitaSaude"
  for select using (owner = auth.uid() or public.is_admin());

drop policy if exists "receitasaudeprocessamento_select_own" on "ReceitaSaudeProcessamento";
create policy "receitasaudeprocessamento_select_own" on "ReceitaSaudeProcessamento"
  for select using (owner = auth.uid() or public.is_admin());

-- "ReceitaSaudeToken": nenhuma policy (deny-all para anon/authenticated).

revoke all on "ReceitaSaudeEmissor" from anon, authenticated;
revoke all on "ReciboReceitaSaude" from anon, authenticated;
revoke all on "ReceitaSaudeProcessamento" from anon, authenticated;
revoke all on "ReceitaSaudeToken" from anon, authenticated;
revoke all on sequence "ReciboReceitaSaude_id_seq" from anon, authenticated;
revoke all on sequence "ReceitaSaudeProcessamento_id_seq" from anon, authenticated;

grant select on "ReceitaSaudeEmissor" to authenticated;
grant select on "ReciboReceitaSaude" to authenticated;
grant select on "ReceitaSaudeProcessamento" to authenticated;

-- ============================================================
-- Gatilhos: recibo ativo trava a exclusao e a mudanca do pagamento
-- ============================================================
-- Funcoes SECURITY DEFINER com search_path fixo: leem "ReciboReceitaSaude"
-- independentemente da RLS de quem chama (inclusive RPCs SECURITY DEFINER do agente).
--
-- Ordem dos gatilhos: o Postgres dispara os BEFORE ROW pelo NOME, em ordem alfabetica
-- (byte a byte). Os de "Recebimento" levam o prefixo "Recebimento_aa_": ficam antes de
-- "Recebimento_cobranca_aa_nota_bloqueia_delete" e de "Recebimento_cobranca_reabre_delete"
-- (que reabre a cobranca recebida por ele). Recusando aqui, o reabrir nem roda; e mesmo que
-- rodasse, a excecao desfaz o comando inteiro.

-- (a) Recebimento: excluir e mudar a data.
create or replace function public._recibo_bloqueia_recebimento()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    if exists (
      select 1
        from "ReciboReceitaSaude" r
        where r.recebimento = old.id
          and r.status in ('processando', 'emitido', 'cancelando')
    ) then
      raise exception 'RECIBO: cancele o recibo do Receita Saúde antes de excluir o recebimento.';
    end if;

    return old;
  end if;

  -- UPDATE OF data_recebimento: so interessa quando a data muda de fato.
  if new.data_recebimento is distinct from old.data_recebimento then
    if exists (
      select 1
        from "ReciboReceitaSaude" r
        where r.recebimento = old.id
          and r.status in ('processando', 'emitido', 'cancelando')
    ) then
      raise exception 'RECIBO: cancele o recibo do Receita Saúde antes de alterar a data do recebimento.';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public._recibo_bloqueia_recebimento() from public, anon, authenticated;

drop trigger if exists "Recebimento_aa_recibo_receita_saude_bloqueia_delete" on "Recebimento";
create trigger "Recebimento_aa_recibo_receita_saude_bloqueia_delete"
  before delete on "Recebimento"
  for each row
  execute function public._recibo_bloqueia_recebimento();

drop trigger if exists "Recebimento_aa_recibo_receita_saude_bloqueia_update" on "Recebimento";
create trigger "Recebimento_aa_recibo_receita_saude_bloqueia_update"
  before update of data_recebimento on "Recebimento"
  for each row
  execute function public._recibo_bloqueia_recebimento();

-- (b) RecebimentoSessao: excluir e mudar valor ou recebimento da linha coberta.
create or replace function public._recibo_bloqueia_recebimento_sessao()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    if old.recibo_receita_saude is not null and exists (
      select 1
        from "ReciboReceitaSaude" r
        where r.id = old.recibo_receita_saude
          and r.status in ('processando', 'emitido', 'cancelando')
    ) then
      raise exception 'RECIBO: cancele o recibo do Receita Saúde antes de excluir o pagamento das sessões.';
    end if;

    return old;
  end if;

  -- UPDATE OF valor_aplicado, recebimento: so interessa quando algum dos dois muda.
  if new.valor_aplicado is distinct from old.valor_aplicado
     or new.recebimento is distinct from old.recebimento then
    if old.recibo_receita_saude is not null and exists (
      select 1
        from "ReciboReceitaSaude" r
        where r.id = old.recibo_receita_saude
          and r.status in ('processando', 'emitido', 'cancelando')
    ) then
      raise exception 'RECIBO: cancele o recibo do Receita Saúde antes de alterar o pagamento das sessões.';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public._recibo_bloqueia_recebimento_sessao() from public, anon, authenticated;

drop trigger if exists "RecebimentoSessao_aa_recibo_receita_saude_bloqueia_delete" on "RecebimentoSessao";
create trigger "RecebimentoSessao_aa_recibo_receita_saude_bloqueia_delete"
  before delete on "RecebimentoSessao"
  for each row
  execute function public._recibo_bloqueia_recebimento_sessao();

drop trigger if exists "RecebimentoSessao_aa_recibo_receita_saude_bloqueia_update" on "RecebimentoSessao";
create trigger "RecebimentoSessao_aa_recibo_receita_saude_bloqueia_update"
  before update of valor_aplicado, recebimento on "RecebimentoSessao"
  for each row
  execute function public._recibo_bloqueia_recebimento_sessao();
