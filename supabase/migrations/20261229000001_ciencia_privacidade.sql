-- Entrega 2 (LGPD): registro de ciencia da Politica de Privacidade pelo
-- paciente (via link "completar cadastro") ou pela profissional (colhida em
-- sessao). SO REGISTRA: nada no sistema bloqueia por falta de ciencia.
create table if not exists "CienciaPrivacidade" (
  id uuid primary key default gen_random_uuid(),
  paciente_id bigint not null references "Paciente"(id) on delete cascade,
  versao_texto text not null check (length(btrim(versao_texto)) > 0),
  metodo text not null check (metodo in ('link', 'manual')),
  declarante text not null check (declarante in ('proprio', 'responsavel')),
  nome_declarante text,
  registrado_em timestamptz not null default now(),
  registrado_por uuid references auth.users(id) on delete set null,
  check (declarante <> 'responsavel' or length(btrim(coalesce(nome_declarante, ''))) > 0)
);

create index if not exists cienciaprivacidade_paciente_idx
  on "CienciaPrivacidade"(paciente_id, registrado_em desc);

alter table "CienciaPrivacidade" enable row level security;

-- Leitura so pelo dono do paciente (e admin). Sem policy de escrita: append-only,
-- gravado apenas pelas RPCs abaixo.
drop policy if exists "cienciaprivacidade_select_dono" on "CienciaPrivacidade";
create policy "cienciaprivacidade_select_dono" on "CienciaPrivacidade"
  for select using (
    exists (
      select 1 from "Paciente" p
      where p.id = "CienciaPrivacidade".paciente_id
        and (p.owner = auth.uid() or public.is_admin())
    )
  );

revoke all on "CienciaPrivacidade" from anon, authenticated;
grant select on "CienciaPrivacidade" to authenticated;

-- Envio da proposta do link: agora exige ciencia (assinatura muda).
drop function if exists public.enviar_proposta_completar_cadastro(text, text, text, text, text, text, date, text, jsonb);
drop function if exists public.enviar_proposta_completar_cadastro(text, text, text, text, text, text, date, text, jsonb, jsonb);

create function public.enviar_proposta_completar_cadastro(
  p_token text,
  p_telefone text,
  p_email text,
  p_endereco text,
  p_cpf text,
  p_rg_numero text,
  p_rg_data_expedicao date,
  p_rg_orgao_emissor text,
  p_anamnese jsonb,
  p_ciencia jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token "TokenCompletarCadastro"%rowtype;
  v_versao text := btrim(coalesce(p_ciencia->>'versao', ''));
  v_declarante text := coalesce(p_ciencia->>'declarante', '');
  v_nome text := nullif(btrim(coalesce(p_ciencia->>'nome', '')), '');
begin
  select * into v_token
  from "TokenCompletarCadastro"
  where token = p_token and usado_em is null and expira_em > now();

  if v_token.id is null then
    raise exception 'TOKEN_INVALIDO' using errcode = 'P0001';
  end if;

  if p_ciencia is null
     or coalesce(p_ciencia->>'ciente', '') <> 'true'
     or v_versao = ''
     or v_declarante not in ('proprio', 'responsavel')
     or (v_declarante = 'responsavel' and v_nome is null)
  then
    raise exception 'CIENCIA_OBRIGATORIA' using errcode = 'P0001';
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

  insert into "CienciaPrivacidade" (paciente_id, versao_texto, metodo, declarante, nome_declarante)
  values (v_token.paciente_id, v_versao, 'link', v_declarante, v_nome);
end;
$$;

revoke all on function public.enviar_proposta_completar_cadastro(text, text, text, text, text, text, date, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.enviar_proposta_completar_cadastro(text, text, text, text, text, text, date, text, jsonb, jsonb) to anon, authenticated;

-- Registro manual pela profissional dona do paciente (ou admin).
create or replace function public.registrar_ciencia_manual(
  p_paciente_id bigint,
  p_versao text,
  p_declarante text,
  p_nome text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_nome text := nullif(btrim(coalesce(p_nome, '')), '');
begin
  if auth.uid() is null or not exists (
    select 1 from "Paciente" p
    where p.id = p_paciente_id and (p.owner = auth.uid() or public.is_admin())
  ) then
    raise exception 'PACIENTE_NAO_ENCONTRADO' using errcode = 'P0001';
  end if;

  if btrim(coalesce(p_versao, '')) = ''
     or p_declarante not in ('proprio', 'responsavel')
     or (p_declarante = 'responsavel' and v_nome is null)
  then
    raise exception 'CIENCIA_OBRIGATORIA' using errcode = 'P0001';
  end if;

  insert into "CienciaPrivacidade" (paciente_id, versao_texto, metodo, declarante, nome_declarante, registrado_por)
  values (p_paciente_id, btrim(p_versao), 'manual', p_declarante, v_nome, auth.uid());
end;
$$;

revoke all on function public.registrar_ciencia_manual(bigint, text, text, text) from public, anon, authenticated;
grant execute on function public.registrar_ciencia_manual(bigint, text, text, text) to authenticated;
