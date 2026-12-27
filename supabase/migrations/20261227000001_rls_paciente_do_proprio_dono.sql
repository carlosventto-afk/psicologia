-- Isolamento entre profissionais: o paciente referenciado precisa ser do
-- proprio dono da linha.
--
-- Antes, as politicas de INSERT/UPDATE de Sessao, Recibo, Recorrencia,
-- Recebimento, CobrancaPix e PacienteResponsavelFinanceiro so checavam
-- owner = auth.uid(). Um profissional podia gravar linha dele apontando para
-- o id de paciente de OUTRO profissional (ids sao sequenciais): a FK servia de
-- oraculo de existencia e travava a exclusao do paciente da vitima.
-- Cobranca, CobrancaSessao e Anamnese ja faziam essa checagem.
--
-- Leitura nunca esteve exposta. O admin continua podendo atualizar (is_admin()),
-- como nas politicas anteriores.

do $$
declare
  t record;
  v_cond text;
begin
  for t in
    select * from (values
      ('Sessao',                        'sessao_insert_own',                        'sessao_update_own',                        true),
      ('Recibo',                        'recibo_insert_own',                        'recibo_update_own',                        false),
      ('Recorrencia',                   'recorrencia_insert_own',                   'recorrencia_update_own',                    false),
      ('Recebimento',                   'recebimento_insert_own',                   'recebimento_update_own',                    false),
      ('CobrancaPix',                   'cobrancapix_insert_own',                   'cobrancapix_update_own',                   false),
      ('PacienteResponsavelFinanceiro', 'pacienteresponsavelfinanceiro_insert_own', 'pacienteresponsavelfinanceiro_update_own', false)
    ) as x(tabela, pol_insert, pol_update, paciente_opcional)
  loop
    v_cond := format(
      '(%s EXISTS (SELECT 1 FROM "Paciente" p WHERE p.id = %I.paciente AND p.owner = auth.uid()))',
      case when t.paciente_opcional then format('%I.paciente IS NULL OR', t.tabela) else '' end,
      t.tabela
    );

    execute format('drop policy if exists %I on public.%I', t.pol_insert, t.tabela);
    execute format(
      'create policy %I on public.%I for insert with check (owner = auth.uid() AND %s)',
      t.pol_insert, t.tabela, v_cond
    );

    execute format('drop policy if exists %I on public.%I', t.pol_update, t.tabela);
    execute format(
      'create policy %I on public.%I for update using ((owner = auth.uid()) OR is_admin()) '
      'with check (is_admin() OR (owner = auth.uid() AND %s))',
      t.pol_update, t.tabela, v_cond
    );
  end loop;
end
$$;
