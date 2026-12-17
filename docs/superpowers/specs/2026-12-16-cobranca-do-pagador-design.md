# Cobrança única do responsável que também é paciente e dos seus dependentes

## Intenção

O responsável financeiro às vezes também é paciente (a mãe faz terapia, o filho também, ela
paga pelos dois). O psicólogo quer uma só cobrança com os atendimentos de ambos, sem refazer
a escolha todo mês.

## Objetivos

- Guardar, por paciente, quem paga (responsável principal).
- "Gerar todas" e "Nova cobrança" trazem o pagador e os dependentes numa só cobrança, com
  opção de separar.
- Documento, nota, Receita Saúde e envio corretos para essa cobrança.

## Não-objetivos

- Dividir as sessões de um paciente entre responsáveis: continua no desenho de 2026-12-07
  (branch `feat/responsavel-principal`), em entrega separada. A parte do principal daquele
  desenho é feita aqui.
- Juntar pela aba "Cobranças" do paciente: continua por paciente.
- Mudar cobranças já criadas ou marcar o principal de alguém automaticamente.

## O que existe hoje

- A cobrança conjunta só existe em "Nova cobrança", depois de escolher o pagador no cartão do
  dependente. "Gerar todas" deixa de fora quem tem 2 ou mais responsáveis, e todo dependente
  tem, porque cada paciente nasce como responsável de si mesmo.
- O paciente da cobrança e o documento vêm da sessão mais antiga. Quando ela é do pagador, o
  tomador da nota sai como "paciente" e a descrição não cita o dependente.
- O responsável "próprio" não guarda CPF nem e-mail. A NFS-e completa pelo cadastro do
  paciente vinculado; o Receita Saúde e o envio da cobrança, não.
- As listas do Receita Saúde e de nota fiscal filtram pelo documento do cadastro do paciente
  da sessão, não pelo da cobrança.

Produção, 2026-12-16 (só contagens): 9 vínculos de dependente com pagador que é paciente; em
8 o documento difere (em 6 o pagador usa recibo e o dependente não). 21 recebimentos de
pacientes com cadastro "recibo" foram cobrados com nota fiscal e entram também na lista do
Receita Saúde; nenhum deles foi marcado como gerado.

## Abordagens

- **A. Guardar quem paga (escolhida pelo usuário).** Resolve todo mês e atende "Gerar todas";
  exige migration.
- **B. Só melhorar "Nova cobrança".** Menor e sem migration, mas a escolha se repete todo mês
  e "Gerar todas" continua deixando o dependente de fora.

## Decisões do usuário

1. Guardar quem paga.
2. O documento é sempre o do pagador.

## Regras

1. **Pagador:** responsável único; com vários, o principal guardado. A escolha feita na tela
   prevalece sobre o guardado.
2. **Junção:** pacientes com sessões pendentes e o mesmo pagador formam um grupo. Se o pagador
   também é paciente, o padrão é juntar, com opção de separar. Nos demais grupos (irmãos com
   responsável que não é paciente), o padrão continua sendo separar.
3. **Documento e emissão (por cobrança ou por sessão):** os do cadastro de paciente do
   pagador, mesmo que no mês só o dependente tenha sessões. O usuário pode trocar antes de
   criar. Se o pagador não é paciente, ele não tem documento próprio: vale a regra atual.
4. **Paciente da cobrança:** o pagador, quando tem sessão nela; senão, o da sessão mais antiga.
5. **Nota:** o tomador é o pagador. A descrição cita os pacientes sempre que algum atendido na
   nota não for o tomador. "Não imprimir na nota fiscal" continua valendo para a nota inteira.
   Na emissão por sessão, a regra vale nota a nota.
6. **Receita Saúde e lista de nota fiscal:** recebimento vindo de cobrança segue o documento da
   cobrança; recebimento avulso segue o cadastro do paciente, como hoje.
7. **CPF e contato do pagador:** o que faltar no responsável vem do cadastro de paciente dele,
   no Receita Saúde e no envio. O contato do dependente nunca é usado.

## Desenho técnico

**Banco** (uma migration): `PacienteResponsavelFinanceiro.principal boolean not null default
false`, índice único parcial `(paciente) where principal` e função
`definir_responsavel_principal(p_paciente, p_responsavel)` (SECURITY INVOKER, confere dono e
vínculo, troca a marca numa transação; nulo remove). `criar_cobranca` não muda: já aceita
sessões de pacientes vinculados ao responsável.

**Regras puras, com testes:** `web/lib/cobranca.js` (pagador, grupos, documento, plano do
"Gerar todas"), `web/lib/nota-fiscal.js` (descrição), `web/lib/cobranca-envio.js` (contato) e
o filtro de documento e o CPF do pagador usados por `web/lib/data/carne-leao.js` e
`web/lib/data/notas-fiscais.js`.

**Telas**

Ficha do paciente: selo "Principal" e os botões "Tornar principal" e "Remover principal".

Gerar todas:

    Mãe Exemplo + Filho Exemplo    6 sessões   R$ 900,00   Recibo
      (x) Uma cobrança só   ( ) Uma por paciente
    Quem paga por Outro Exemplo?  [Escolha... v]  [x] Guardar como principal

Quem ficar sem escolha continua em "Ficam de fora". "Desfazer" vale para a cobrança conjunta.

Nova cobrança: o responsável já vem escolhido pelo principal, com "Guardar como principal" ao
trocar, e o grupo do pagador que é paciente já vem em "Sim, juntar". O documento do grupo
aparece num seletor próprio. Recebimento em lote e aba do paciente também já trazem o
principal escolhido.

## Testes

- Unitários das regras 1 a 7, com a sessão mais antiga do pagador e depois do dependente.
- Smoke no navegador com conta descartável: guardar o principal, gerar todas com a cobrança
  única, separar, desfazer, criar por "Nova cobrança". Sem emitir nota real.
- Ensaio da migration num único bloco no servidor, desfeito no fim. A aplicação em produção
  depende de autorização do usuário e vem antes do deploy do app.

## Riscos

- A regra 6 muda o que já aparece: os 21 recebimentos acima saem da lista do Receita Saúde.
  É o esperado, pois a cobrança deles é por nota fiscal, mas precisa ser conferido pelo usuário.
- O principal vira escolha silenciosa. O selo na ficha e o pagador visível em cada tela
  compensam.
- Sessões do dependente passam a sair no documento do pagador mesmo com outro no cadastro.
