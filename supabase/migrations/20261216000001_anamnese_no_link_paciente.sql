-- Inclui campos de anamnese no link de completar cadastro do paciente.
-- Apenas os campos que o paciente pode responder (exclui atendido_desde,
-- desenvolvimento_queixa e hipotese_diagnostica, que sao observacao clinica).

alter table "PropostaCompletarCadastro"
  add column medicacao_em_uso_pendente text,
  add column medico_responsavel_pendente text,
  add column terapia_desde_pendente text,
  add column queixa_inicial_pendente text,
  add column historico_familiar_pendente text,
  add column tratamento_anterior_pendente text,
  add column uso_substancias_pendente text,
  add column expectativas_pendente text;

-- buscar_dados_completar_cadastro: inclui a anamnese existente (se houver)
-- para que o paciente veja o que ja foi preenchido.
create or replace function public.buscar_dados_completar_cadastro(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token "TokenCompletarCadastro"%rowtype;
  v_paciente "Paciente"%rowtype;
  v_anamnese "Anamnese"%rowtype;
begin
  select * into v_token
  from "TokenCompletarCadastro"
  where token = p_token and usado_em is null and expira_em > now();

  if v_token.id is null then
    raise exception 'TOKEN_INVALIDO' using errcode = 'P0001';
  end if;

  select * into v_paciente from "Paciente" where id = v_token.paciente_id;
  select * into v_anamnese from "Anamnese" where paciente = v_token.paciente_id;

  return jsonb_build_object(
    'nome', v_paciente.nome,
    'telefone', v_paciente.telefone,
    'email', v_paciente.email,
    'endereco', v_paciente.endereco,
    'cpf', v_paciente.cpf,
    'rg_numero', v_paciente.rg_numero,
    'rg_data_expedicao', v_paciente.rg_data_expedicao,
    'rg_orgao_emissor', v_paciente.rg_orgao_emissor,
    'medicacao_em_uso', v_anamnese.medicacao_em_uso,
    'medico_responsavel', v_anamnese.medico_responsavel,
    'terapia_desde', v_anamnese.terapia_desde,
    'queixa_inicial', v_anamnese.queixa_inicial,
    'historico_familiar', v_anamnese.historico_familiar,
    'tratamento_anterior', v_anamnese.tratamento_anterior,
    'uso_substancias', v_anamnese.uso_substancias,
    'expectativas', v_anamnese.expectativas
  );
end;
$$;

-- enviar_proposta_completar_cadastro: aceita anamnese via jsonb.
-- Precisa dropar a funcao antiga porque a assinatura muda.
drop function public.enviar_proposta_completar_cadastro(text, text, text, text, text, text, date, text);

create function public.enviar_proposta_completar_cadastro(
  p_token text,
  p_telefone text,
  p_email text,
  p_endereco text,
  p_cpf text,
  p_rg_numero text,
  p_rg_data_expedicao date,
  p_rg_orgao_emissor text,
  p_anamnese jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token "TokenCompletarCadastro"%rowtype;
begin
  select * into v_token
  from "TokenCompletarCadastro"
  where token = p_token and usado_em is null and expira_em > now();

  if v_token.id is null then
    raise exception 'TOKEN_INVALIDO' using errcode = 'P0001';
  end if;

  update "TokenCompletarCadastro" set usado_em = now() where id = v_token.id;

  insert into "PropostaCompletarCadastro" (
    paciente_id, token_id,
    telefone_pendente, email_pendente, endereco_pendente,
    cpf_pendente, rg_numero_pendente, rg_data_expedicao_pendente, rg_orgao_emissor_pendente,
    medicacao_em_uso_pendente, medico_responsavel_pendente, terapia_desde_pendente,
    queixa_inicial_pendente, historico_familiar_pendente, tratamento_anterior_pendente,
    uso_substancias_pendente, expectativas_pendente
  ) values (
    v_token.paciente_id, v_token.id,
    p_telefone, p_email, p_endereco,
    p_cpf, p_rg_numero, p_rg_data_expedicao, p_rg_orgao_emissor,
    p_anamnese->>'medicacao_em_uso', p_anamnese->>'medico_responsavel', p_anamnese->>'terapia_desde',
    p_anamnese->>'queixa_inicial', p_anamnese->>'historico_familiar', p_anamnese->>'tratamento_anterior',
    p_anamnese->>'uso_substancias', p_anamnese->>'expectativas'
  );
end;
$$;

revoke all on function public.enviar_proposta_completar_cadastro(text, text, text, text, text, text, date, text, jsonb) from public, anon, authenticated;
grant execute on function public.enviar_proposta_completar_cadastro(text, text, text, text, text, text, date, text, jsonb) to anon;

-- aceitar_proposta_completar_cadastro: faz upsert na Anamnese quando o
-- profissional aceita campos de anamnese.
create or replace function public.aceitar_proposta_completar_cadastro(p_proposta_id uuid, p_campos_aceitos text[])
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_proposta "PropostaCompletarCadastro"%rowtype;
  v_tem_anamnese boolean := false;
begin
  select pc.* into v_proposta
  from "PropostaCompletarCadastro" pc
  join "Paciente" p on p.id = pc.paciente_id
  where pc.id = p_proposta_id and (p.owner = auth.uid() or public.is_admin());

  if v_proposta.id is null then
    raise exception 'PROPOSTA_NAO_ENCONTRADA' using errcode = 'P0001';
  end if;

  if v_proposta.status = 'aceita' then
    raise exception 'JA_DECIDIDA' using errcode = 'P0001';
  end if;

  if v_proposta.status = 'rejeitada' and now() > v_proposta.criado_em + interval '60 days' then
    raise exception 'PRAZO_EXPIRADO' using errcode = 'P0001';
  end if;

  -- Atualiza dados cadastrais do paciente (mesmo de antes)
  update "Paciente" set
    telefone = case when 'telefone' = any(p_campos_aceitos) then v_proposta.telefone_pendente else telefone end,
    email = case when 'email' = any(p_campos_aceitos) then v_proposta.email_pendente else email end,
    endereco = case when 'endereco' = any(p_campos_aceitos) then v_proposta.endereco_pendente else endereco end,
    cpf = case when 'cpf' = any(p_campos_aceitos) then v_proposta.cpf_pendente else cpf end,
    rg_numero = case when 'rg_numero' = any(p_campos_aceitos) then v_proposta.rg_numero_pendente else rg_numero end,
    rg_data_expedicao = case when 'rg_data_expedicao' = any(p_campos_aceitos) then v_proposta.rg_data_expedicao_pendente else rg_data_expedicao end,
    rg_orgao_emissor = case when 'rg_orgao_emissor' = any(p_campos_aceitos) then v_proposta.rg_orgao_emissor_pendente else rg_orgao_emissor end
  where id = v_proposta.paciente_id;

  -- Verifica se algum campo de anamnese foi aceito
  v_tem_anamnese := array['medicacao_em_uso','medico_responsavel','terapia_desde',
    'queixa_inicial','historico_familiar','tratamento_anterior',
    'uso_substancias','expectativas'] && p_campos_aceitos;

  if v_tem_anamnese then
    insert into "Anamnese" (paciente,
      medicacao_em_uso, medico_responsavel, terapia_desde, queixa_inicial,
      historico_familiar, tratamento_anterior, uso_substancias, expectativas
    ) values (
      v_proposta.paciente_id,
      case when 'medicacao_em_uso' = any(p_campos_aceitos) then v_proposta.medicacao_em_uso_pendente end,
      case when 'medico_responsavel' = any(p_campos_aceitos) then v_proposta.medico_responsavel_pendente end,
      case when 'terapia_desde' = any(p_campos_aceitos) then v_proposta.terapia_desde_pendente end,
      case when 'queixa_inicial' = any(p_campos_aceitos) then v_proposta.queixa_inicial_pendente end,
      case when 'historico_familiar' = any(p_campos_aceitos) then v_proposta.historico_familiar_pendente end,
      case when 'tratamento_anterior' = any(p_campos_aceitos) then v_proposta.tratamento_anterior_pendente end,
      case when 'uso_substancias' = any(p_campos_aceitos) then v_proposta.uso_substancias_pendente end,
      case when 'expectativas' = any(p_campos_aceitos) then v_proposta.expectativas_pendente end
    )
    on conflict (paciente) do update set
      medicacao_em_uso = case when 'medicacao_em_uso' = any(p_campos_aceitos) then v_proposta.medicacao_em_uso_pendente else "Anamnese".medicacao_em_uso end,
      medico_responsavel = case when 'medico_responsavel' = any(p_campos_aceitos) then v_proposta.medico_responsavel_pendente else "Anamnese".medico_responsavel end,
      terapia_desde = case when 'terapia_desde' = any(p_campos_aceitos) then v_proposta.terapia_desde_pendente else "Anamnese".terapia_desde end,
      queixa_inicial = case when 'queixa_inicial' = any(p_campos_aceitos) then v_proposta.queixa_inicial_pendente else "Anamnese".queixa_inicial end,
      historico_familiar = case when 'historico_familiar' = any(p_campos_aceitos) then v_proposta.historico_familiar_pendente else "Anamnese".historico_familiar end,
      tratamento_anterior = case when 'tratamento_anterior' = any(p_campos_aceitos) then v_proposta.tratamento_anterior_pendente else "Anamnese".tratamento_anterior end,
      uso_substancias = case when 'uso_substancias' = any(p_campos_aceitos) then v_proposta.uso_substancias_pendente else "Anamnese".uso_substancias end,
      expectativas = case when 'expectativas' = any(p_campos_aceitos) then v_proposta.expectativas_pendente else "Anamnese".expectativas end,
      atualizado_em = now();
  end if;

  update "PropostaCompletarCadastro" set status = 'aceita', decidido_em = now() where id = p_proposta_id;
end;
$$;
