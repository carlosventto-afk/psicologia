-- "Hoje" no horário de Brasília (item 56). O banco roda em UTC, 3 horas à
-- frente: a partir das 21h em Brasília, current_date já é o dia seguinte, e o
-- que o assistente de WhatsApp registrava saía com a data de amanhã.
--
-- As funções abaixo são as que estavam no ar em 2026-12-04; muda só o cálculo
-- do dia. CREATE OR REPLACE mantém as permissões (só service_role executa).
-- Conferir: node scripts/verificar_hoje_banco.mjs

CREATE OR REPLACE FUNCTION public.agent_gerar_recibo(p_whatsapp_number text, p_sessao_id bigint, p_consultorio_id bigint DEFAULT NULL::bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner uuid;
  v_paciente_id bigint;
  v_consultorio_id bigint;
  v_recibo_id bigint;
begin
  v_owner := public._agent_get_owner_uuid(p_whatsapp_number);

  select s.paciente, p.consultorio into v_paciente_id, v_consultorio_id
  from "Sessao" s
  join "Paciente" p on p.id = s.paciente
  where s.id = p_sessao_id and s.owner = v_owner;

  if v_paciente_id is null then
    raise exception 'SESSAO_NAO_ENCONTRADA' using errcode = 'P0001';
  end if;

  if v_consultorio_id is null then
    raise exception 'PACIENTE_SEM_CONSULTORIO' using errcode = 'P0001';
  end if;

  insert into "Recibo" (sessao, consultorio, paciente, data_emissao, owner)
  values (p_sessao_id, v_consultorio_id, v_paciente_id, (now() at time zone 'America/Sao_Paulo')::date, v_owner)
  returning id into v_recibo_id;

  return v_recibo_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.agent_registrar_lancamento_despesa(p_whatsapp_number text, p_descricao text, p_valor numeric, p_data date DEFAULT (now() at time zone 'America/Sao_Paulo')::date, p_conta_id bigint DEFAULT NULL::bigint, p_consultorio_id bigint DEFAULT NULL::bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner uuid;
  v_lancamento_id bigint;
begin
  v_owner := public._agent_get_owner_uuid(p_whatsapp_number);

  if p_conta_id is not null and not exists (
    select 1 from "ContaFinanceira" where id = p_conta_id and owner = v_owner
  ) then
    raise exception 'CONTA_INVALIDA' using errcode = 'P0001';
  end if;

  insert into "LancamentoFinanceiro" (data, descricao, valor, tipo, conta, owner)
  values (p_data, p_descricao, p_valor, 'Despesa', p_conta_id, v_owner)
  returning id into v_lancamento_id;

  return v_lancamento_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.agent_registrar_pagamento_sessao(p_whatsapp_number text, p_sessao_id bigint, p_valor numeric, p_forma_pagamento text, p_conta_id bigint, p_consultorio_id bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_owner uuid;
  v_paciente_id bigint;
  v_valor_sessao numeric;
  v_saldo_devedor numeric;
  v_responsavel_id bigint;
  v_lancamento_id bigint;
  v_recebimento_id bigint;
begin
  v_owner := public._agent_get_owner_uuid(p_whatsapp_number);

  select s.paciente, s.valor into v_paciente_id, v_valor_sessao
  from "Sessao" s
  where s.id = p_sessao_id and s.owner = v_owner;

  if v_paciente_id is null then
    raise exception 'SESSAO_NAO_ENCONTRADA' using errcode = 'P0001';
  end if;

  select v_valor_sessao - coalesce(sum(rs.valor_aplicado), 0) into v_saldo_devedor
  from "RecebimentoSessao" rs
  where rs.sessao = p_sessao_id;

  if v_saldo_devedor is null or v_saldo_devedor <= 0 then
    raise exception 'SESSAO_JA_QUITADA' using errcode = 'P0001';
  end if;

  select id into v_responsavel_id
  from "ResponsavelFinanceiro"
  where paciente_vinculado = v_paciente_id;

  if v_responsavel_id is null then
    raise exception 'RESPONSAVEL_FINANCEIRO_NAO_ENCONTRADO' using errcode = 'P0001';
  end if;

  insert into "LancamentoFinanceiro" (data, descricao, valor, tipo, conta, sessao, owner)
  values ((now() at time zone 'America/Sao_Paulo')::date, 'Recebimento de sessão', v_saldo_devedor, 'Receita', p_conta_id, null, v_owner)
  returning id into v_lancamento_id;

  insert into "Recebimento" (paciente, responsavel_financeiro, data_recebimento, valor_total, forma_pagamento, conta, lancamento, owner)
  values (v_paciente_id, v_responsavel_id, (now() at time zone 'America/Sao_Paulo')::date, v_saldo_devedor, p_forma_pagamento, p_conta_id, v_lancamento_id, v_owner)
  returning id into v_recebimento_id;

  insert into "RecebimentoSessao" (recebimento, sessao, valor_aplicado, owner)
  values (v_recebimento_id, p_sessao_id, v_saldo_devedor, v_owner);

  update "Sessao"
  set status = 'Realizada', "Realizado" = true
  where id = p_sessao_id;

  return jsonb_build_object('pagamento_id', v_recebimento_id, 'lancamento_id', v_lancamento_id);
end;
$function$;

alter table "Recibo" alter column data_emissao set default (now() at time zone 'America/Sao_Paulo')::date;
