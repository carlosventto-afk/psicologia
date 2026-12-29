# Retenção do histórico do agente e transparência (LGPD) — entrega 1 de 3

Data: 2026-12-28. Parte da auditoria de isolamento (brechas 3 e 5). Ordem acordada: **1 retenção e transparência**, 2 consentimento, 3 titular e guarda. Criptografia por coluna fica **adiada por decisão do dono** (a chave teria que ficar no banco porque o agente e o link do paciente gravam Anamnese por funções SQL; ganho só contra vazamento de backup).

## Intenção
O histórico das conversas do agente de WhatsApp (`n8n_chat_histories`, 316 mensagens) e o log de chamadas (`agent_audit_log`, campos `parametros` e `resultado`) podem conter conteúdo clínico e hoje nunca são apagados. Além disso, não existe política de privacidade nem termo de operador, e a transferência de conteúdo ao Gemini (LGPD art. 33) não está documentada.

## Metas
- Apagar automaticamente o histórico de conversa com mais de **30 dias** e o log do agente com mais de **90 dias**.
- Publicar **Política de Privacidade** e **Termo de Operador de Dados** em `/privacidade`, listando suboperadores, finalidade, retenção e canal do titular.

## Fora do escopo
Criptografia por coluna; consentimento do paciente (entrega 2); exportação, arquivamento e guarda (entrega 3); texto jurídico final (as páginas saem como minuta para revisão de advogado).

## Restrições
- `n8n_chat_histories` **não tem coluna de data** (só id, session_id, message). O n8n insere sem informar data, então uma coluna `criado_em default now()` preenche sozinha. Linhas atuais recebem a data da migration (expiram 30 dias depois).
- O agente usa a memória de conversa; 30 dias não prejudica o uso diário.
- Tabelas continuam sem acesso para anon e authenticated.

## Abordagens
- **A. `pg_cron` no Supabase (escolhida).** Extensão disponível (1.6.4, não instalada). Uma função SQL apaga e o agendador diário a chama. Sem deploy, sem variável de ambiente, roda mesmo com o app fora. Contra: agendamento fica no banco, não no n8n.
- B. Rota do app com segredo chamada pelo n8n (padrão do Carnê-Leão). Exige deploy, variável no EasyPanel e workflow novo no n8n; falha em silêncio se o n8n parar.
- C. Trigger que apaga ao inserir. Mistura limpeza com gravação e deixa conversa antiga parada em quem parou de usar. Descartada.

## Design
1. Migration: `create extension pg_cron`; `alter table n8n_chat_histories add column criado_em timestamptz not null default now()` + índice; função `public.expurgar_historico_agente(p_dias_chat int default 30, p_dias_auditoria int default 90) returns jsonb` (security definer, `search_path=public`, execute só para service_role; devolve quantas linhas apagou); `cron.schedule('expurgo-historico-agente', '0 6 * * *', ...)` (03:00 de Brasília). Um registro de cada execução fica em `cron.job_run_details`.
2. Páginas públicas `/privacidade` (política) e `/termos-operador`, com link no rodapé da home e do blog. Conteúdo: controlador (o profissional) e operador (PsiAgente); dados tratados; bases legais; suboperadores com país: Supabase (banco/auth, região São Paulo), VPS própria, Evolution API e n8n (próprios), Google Gemini (EUA), Resend (EUA), Asaas, Rebots e provedores de NFS-e; retenção (30/90 dias do agente; prontuário até a entrega 3); direitos do titular via o profissional; contato.
3. Teste: ensaio em bloco único com rollback (linhas com datas antigas e novas, confirmar contagens e que o job existe); smoke das páginas novas no navegador (200, links, 375px).

## Calls minhas (para corrigir)
30 e 90 dias; horário 03:00 BRT; suboperadores e países conforme o que o código usa hoje (a lista final precisa ser confirmada por você); páginas como minuta sem pretensão de parecer jurídico.

## Fica para o construtor
Estilo visual das páginas (seguir `/termos`), texto exato, nome do link no rodapé.
