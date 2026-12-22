# Receita Saúde via Rebots: o que a execução por subagentes ensinou

**Contexto:** 18 tarefas executadas por subagentes (um implementador por tarefa, um revisor por tarefa, onda de reforço, revisão final do branch). Branch local `feat/receita-saude-rebots`; nada em produção.

**O que o plano errou (e a revisão pegou):**
- `cpfValido` do projeto só confere o tamanho; o plano mandava usá-lo para dígitos verificadores. Criada `cpfComDigitosValidos`.
- "Emitir de novo" copiando o snapshot reenviaria o mesmo CPF errado: passou a reler as linhas atuais.
- Rota externa só funciona sem sessão se estiver em `PUBLIC_PATHS` de `web/lib/supabase/proxy.js` (o plano esquecia).
- A lista de ações que disparam a emissão omitia `marcarAtendimentoRealizado`, que também chama `criarRecebimento`.
- O plano não previa que tirar `liberado` ou rebaixar o plano precisa parar a emissão automática (só as ações manuais conferiam).
- Recibo em `fila`/`erro` guardava valor e data de um pagamento que podia ser editado ou apagado depois.
- Excluir paciente com recibo apagava vínculos antes de falhar na FK.

**Falso positivo de revisão:** "migration sem `lock_timeout`". O `scripts/aplicar_migration.mjs` já faz `set local lock_timeout/statement_timeout` numa transação. Moral: antes de mexer em SQL por apontamento de revisão, conferir o que o executor da migration já garante.

**Armadilhas de ambiente:**
- `node --test lib/receita-saude/` (forma de diretório) falha neste Windows/Node; usar glob explícito.
- A worktree não tem `node_modules` nem `web/.env.local`; `npm ci` em `web/`, e variáveis Supabase FICTÍCIAS só inline na linha de comando para o build.
- `git merge-base main HEAD` enganou: o `main` local estava defasado; o ponto de partida real foi achado pelo primeiro commit da feature.
- Um diff de branch inteiro passa de 1 MB: para a revisão final, gerar um diff só de código-fonte (sem testes/docs) e revisar em partes.

**Em aberto (precisa do dono):** respostas da Rebots (255 x 230, procuração para CNPJ, cobrança de callback com erro, piso de 10 emissores, cancelamento após troca de CPF), liberação da rota de emissão, certificado A1, `CNPJ_DA_PSIAGENTE` e texto do termo, decisão sobre cobrar falha de escopo plataforma ao profissional. Detalhes em `docs/receita-saude-operacao.md`.

**Fix permanente sugerido:** o gerador de planos deveria listar, em cada tarefa de gatilho, todos os chamadores do ponto de entrada (grep de `criarRecebimento(`), e toda tarefa de emissão automática deveria ter uma linha "o que acontece quando o acesso é revogado".
