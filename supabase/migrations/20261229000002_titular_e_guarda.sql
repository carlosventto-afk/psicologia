-- Entrega 3 (LGPD): direitos do titular e guarda do prontuario.
-- Prazo padrao de guarda: 20 anos a partir do ultimo registro clinico (decisao do
-- dono em 2026-12-29; constante equivalente em web/lib/guarda.js).
create table if not exists "EventoTitular" (
  id uuid primary key default gen_random_uuid(),
  paciente_id bigint references "Paciente"(id) on delete set null,
  tipo text not null check (tipo in ('exportacao', 'anonimizacao')),
  registrado_em timestamptz not null default now(),
  registrado_por uuid references auth.users(id) on delete set null
);

create index if not exists eventotitular_paciente_idx on "EventoTitular"(paciente_id, registrado_em desc);

alter table "EventoTitular" enable row level security;

-- Leitura pelo dono do paciente (e admin); escrita so pelas RPCs (append-only).
drop policy if exists "eventotitular_select_dono" on "EventoTitular";
create policy "eventotitular_select_dono" on "EventoTitular"
  for select using (
    registrado_por = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from "Paciente" p
      where p.id = "EventoTitular".paciente_id and p.owner = auth.uid()
    )
  );

revoke all on "EventoTitular" from anon, authenticated;
grant select on "EventoTitular" to authenticated;

-- Ultimo registro clinico: maior entre ultima sessao, anamnese e retornos da anamnese;
-- sem nenhum, a data de criacao do paciente.
create or replace function public.ultimo_registro_clinico(p_paciente_id bigint)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_criado timestamptz;
  v_ultimo timestamptz;
begin
  select p.created_at into v_criado
  from "Paciente" p
  where p.id = p_paciente_id and (p.owner = auth.uid() or public.is_admin());

  if not found then
    raise exception 'PACIENTE_NAO_ENCONTRADO' using errcode = 'P0001';
  end if;

  select greatest(
    (select max(s.data)::timestamptz from "Sessao" s where s.paciente = p_paciente_id),
    (select max(a.atualizado_em) from "Anamnese" a where a.paciente = p_paciente_id),
    (select max(f.criado_em) from "AnamneseFollowup" f
       join "Anamnese" a on a.id = f.anamnese where a.paciente = p_paciente_id)
  ) into v_ultimo;

  return coalesce(v_ultimo, v_criado);
end;
$$;

revoke all on function public.ultimo_registro_clinico(bigint) from public, anon, authenticated;
grant execute on function public.ultimo_registro_clinico(bigint) to authenticated;

create or replace function public.registrar_exportacao_paciente(p_paciente_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not exists (
    select 1 from "Paciente" p
    where p.id = p_paciente_id and (p.owner = auth.uid() or public.is_admin())
  ) then
    raise exception 'PACIENTE_NAO_ENCONTRADO' using errcode = 'P0001';
  end if;

  insert into "EventoTitular" (paciente_id, tipo, registrado_por)
  values (p_paciente_id, 'exportacao', auth.uid());
end;
$$;

revoke all on function public.registrar_exportacao_paciente(bigint) from public, anon, authenticated;
grant execute on function public.registrar_exportacao_paciente(bigint) to authenticated;

-- Anonimizacao: elimina o dado pessoal depois do prazo de guarda e preserva sessoes,
-- cobrancas e recibos (guarda fiscal propria e vinculos).
create or replace function public.anonimizar_paciente(p_paciente_id bigint, p_prazo_anos int default 20)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ativo boolean;
  v_ultimo timestamptz;
  v_rotulo text := 'Paciente anonimizado #' || p_paciente_id;
begin
  if auth.uid() is null then
    raise exception 'PACIENTE_NAO_ENCONTRADO' using errcode = 'P0001';
  end if;

  select p.ativo into v_ativo
  from "Paciente" p
  where p.id = p_paciente_id and (p.owner = auth.uid() or public.is_admin())
  for update;

  if not found then
    raise exception 'PACIENTE_NAO_ENCONTRADO' using errcode = 'P0001';
  end if;

  if p_prazo_anos is null or p_prazo_anos < 1 then
    raise exception 'PRAZO_INVALIDO' using errcode = 'P0001';
  end if;

  if v_ativo then
    raise exception 'PACIENTE_ATIVO' using errcode = 'P0001';
  end if;

  v_ultimo := public.ultimo_registro_clinico(p_paciente_id);
  if now() < v_ultimo + make_interval(years => p_prazo_anos) then
    raise exception 'GUARDA_VIGENTE' using errcode = 'P0001';
  end if;

  update "Paciente" set
    nome = v_rotulo, apelido = null, data_nascimento = null, telefone = null, email = null,
    endereco = null, observacoes = null, cpf = null, rg_numero = null, rg_data_expedicao = null,
    rg_orgao_emissor = null, documento = null, whatsapp_lembrete_opt_in = false
  where id = p_paciente_id;

  update "ResponsavelFinanceiro" set nome = v_rotulo, cpf_cnpj = null, telefone = null, email = null
  where paciente_vinculado = p_paciente_id;

  delete from "Anamnese" where paciente = p_paciente_id;
  update "Sessao" set anotacoes = null where paciente = p_paciente_id;
  delete from "PropostaCompletarCadastro" where paciente_id = p_paciente_id;
  delete from "TokenCompletarCadastro" where paciente_id = p_paciente_id;
  delete from "CienciaPrivacidade" where paciente_id = p_paciente_id;

  insert into "EventoTitular" (paciente_id, tipo, registrado_por)
  values (p_paciente_id, 'anonimizacao', auth.uid());
end;
$$;

revoke all on function public.anonimizar_paciente(bigint, int) from public, anon, authenticated;
grant execute on function public.anonimizar_paciente(bigint, int) to authenticated;
