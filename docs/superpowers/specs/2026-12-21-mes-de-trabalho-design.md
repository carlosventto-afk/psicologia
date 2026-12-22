# Competência (mês de trabalho) lembrada nas telas de cobrança e sessões

## Intenção
Achar rápido cobranças e sessões de um mês. A pessoa escolhe o mês uma vez e as telas seguintes já abrem nele, sem
escolher de novo a cada tela.

## Hoje
- Cobranças: já tem um campo de mês, mas só filtra ao clicar em "Filtrar" e não lembra a escolha.
- Nova cobrança: "Mês de referência" (padrão: mês anterior), escolhido de novo a cada visita.
- Cadastro do paciente: a aba "Sessões" lista tudo, sem filtro; "Receber Sessões" e "Sessões sem cobrança" também.

## Desenho
- **Competência lembrada**: um cookie `mes_trabalho` ("AAAA-MM") guarda o mês. Sem cookie = todos os meses.
  Vale por navegador, 1 ano, sem migration.
- **Controle único** no topo de cada tela: `Competência: [dez/2026] · Ver todos`. Trocar o mês aplica na hora (sem
  botão "Filtrar"), grava o cookie e recarrega a tela. "Ver todos" apaga o cookie.
- **Telas que obedecem** (a competência filtra a lista):
  1. Cobranças (substitui o campo de mês atual; "Relatório em aberto" e "Enviar cobranças" herdam o mês, como já fazem).
  2. Nova cobrança (o mês de referência abre na competência lembrada; sem ela, continua o mês anterior. Aqui não existe
     "Ver todos", o mês é obrigatório).
  3. Paciente > aba Sessões, aba Cobranças, "Sessões sem cobrança" e a página "Receber Sessões".
- **Regra do mês efetivo**: `?mes=AAAA-MM` na URL (link vindo de fora) > cookie > todos. `?mes=todos` força todos.
  Mês inválido é ignorado.
- **Filtro das sessões**: pela data da sessão. Cobranças: regra que já existe (`cobrancaNoMes`).
- **Aviso de lista filtrada**: com competência ativa, a lista mostra "N sessões em dez/2026 (M no total) · Ver todos",
  para ninguém achar que uma sessão ou cobrança sumiu. Lista vazia no mês diz isso e oferece "Ver todos".
- **Rótulo**: "Competência" (a palavra da usuária). Fácil de trocar.

## Fora do escopo
Agenda (tem navegação por data própria), Financeiro, Notas fiscais, guardar a competência no banco por usuário
(seguiria entre aparelhos), e a "Competência da nota" das configurações de NFS-e (é outra coisa: qual data vai na nota).

## Abordagens
- **Cookie + controle único (escolhida)**: simples, sem migration, servidor já sabe o mês na renderização (sem piscar).
  Contra: vale por navegador, não por conta.
- Só adicionar filtro de mês em cada lista, sem memória: não surpreende, mas não resolve "definir uma vez".
- Guardar no banco por usuário: segue entre aparelhos, mas pede migration e uma ida ao banco por tela. Fica para
  depois, se pedirem.

## Para quem for construir
- Função pura `mesEfetivo({ param, cookie })` e `sessaoNoMes(sessao, mes)` em `web/lib/cobranca.js`, com teste unitário
  (`.test.mjs`, padrão do projeto).
- Server Action `definirCompetencia(mes)` grava ou apaga o cookie (`httpOnly`, `sameSite: lax`, `path: /`); a Action
  re-renderiza a tela sozinha.
- Componente cliente `CompetenciaBar` reaproveitado nas telas acima.
- `RecebimentoLoteForm` e `AgruparSessoesForm` precisam funcionar com a lista já filtrada.
- Conferir em build + preview (não no dev server): trocar o mês numa tela e ver a outra abrir no mesmo mês.
- Next 16: ler `node_modules/next/dist/docs/` antes de usar `cookies()` em Server Action.
