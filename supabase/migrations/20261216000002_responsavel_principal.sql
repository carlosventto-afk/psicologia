-- Responsavel financeiro principal: quem paga por um paciente que tem mais de um
-- responsavel. Guardado no vinculo, no maximo um por paciente. Ninguem e marcado
-- automaticamente: sem principal, as telas continuam pedindo a escolha.

alter table "PacienteResponsavelFinanceiro"
  add column if not exists principal boolean not null default false;

create unique index if not exists pacienteresponsavelfinanceiro_um_principal
  on "PacienteResponsavelFinanceiro" (paciente)
  where principal;

-- Troca o principal numa so transacao. p_responsavel nulo remove a marca.
create or replace function public.definir_responsavel_principal(
  p_paciente bigint,
  p_responsavel bigint
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_owner uuid := auth.uid();
begin
  if v_owner is null then
    raise exception 'COBRANCA: usuário não autenticado.';
  end if;

  -- Trava o paciente: duas trocas ao mesmo tempo nao disputam o indice unico.
  perform 1 from "Paciente" where id = p_paciente and owner = v_owner for update;
  if not found then
    raise exception 'COBRANCA: paciente não encontrado.';
  end if;

  update "PacienteResponsavelFinanceiro"
    set principal = false
    where paciente = p_paciente and principal and responsavel is distinct from p_responsavel;

  if p_responsavel is not null then
    update "PacienteResponsavelFinanceiro"
      set principal = true
      where paciente = p_paciente and responsavel = p_responsavel;
    if not found then
      raise exception 'COBRANCA: responsável financeiro não vinculado a este paciente.';
    end if;
  end if;
end;
$$;

revoke all on function public.definir_responsavel_principal(bigint, bigint) from public, anon;
grant execute on function public.definir_responsavel_principal(bigint, bigint) to authenticated;
