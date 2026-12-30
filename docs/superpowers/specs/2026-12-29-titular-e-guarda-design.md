# Direitos do titular e guarda do prontuário — design (entrega 3 de 3)

Aprovado pelo dono em 2026-12-29: abordagem A, prazo padrão de guarda 20 anos.

## Intenção
Permitir que a profissional atenda o pedido do titular (LGPD art. 18: acesso e portabilidade) sem depender do suporte, e impedir que dado clínico seja eliminado antes do prazo de guarda (CFP Res. 001/2009: mínimo 5 anos, ainda citada como vigente em 2025; Lei 13.787/2018: 20 anos a partir do último registro, se aplicável ao consultório — a confirmar na revisão jurídica). Prazo padrão = 20 anos, numa constante única, fácil de baixar.

## Não objetivos
Anonimização automática por cron (abordagem B, futura); eliminar documentos fiscais (NFS-e/recibos têm guarda fiscal própria); alterar o acesso do admin (brecha 2 adiada); criptografia por coluna.

## O que já existe e muda pouco
- O banco já impede apagar paciente com sessão, recibo, cobrança etc. (FKs sem cascade). Só `Anamnese`, tokens, propostas e ciência apagam em cascata. Hoje um paciente só com anamnese pode ser excluído: isso passa a ser bloqueado.
- "Desativar paciente" já existe e serve como "encerrar atendimento" (sem coluna nova).

## Desenho
1. **Guarda** — `PRAZO_GUARDA_ANOS = 20` em `web/lib/guarda.js`. Último registro clínico = maior entre data da última sessão, `Anamnese.atualizado_em`, último `AnamneseFollowup.criado_em`; sem nenhum, `Paciente.created_at`. Calculado no banco por `ultimo_registro_clinico(paciente)`.
2. **Situação** (`situacaoGuarda`): `livre` (sem sessão nem anamnese: pode excluir), `em_guarda` (há conteúdo clínico, prazo não venceu; mostra data de liberação), `anonimizavel` (prazo vencido e paciente desativado), `vencido_ativo` (prazo vencido mas ainda ativo: pedir para desativar antes).
3. **Anonimização** (no lugar de "excluir definitivamente"; ajuste meu, ver Ruling): RPC `anonimizar_paciente(paciente, prazo_anos default 20)`, só dono/admin, exige paciente desativado e prazo vencido (`GUARDA_VIGENTE` caso contrário). Substitui nome por "Paciente anonimizado #id" e limpa apelido, contatos, endereço, documentos, data de nascimento e observações; apaga anamnese e retornos, limpa `Sessao.anotacoes`, apaga tokens/propostas/ciência; anonimiza o responsável financeiro "próprio" do paciente. Mantém sessões, cobranças e recibos (guarda fiscal e vínculos).
   - **Ruling:** o aprovado dizia "Excluir definitivamente"; sessões, cobranças e recibos têm FKs sem cascade e guarda fiscal própria, então apagar a linha é inviável sem destruir histórico financeiro. A anonimização elimina o dado pessoal e preserva o financeiro. Custo se errado: o dono pode preferir exclusão física; é uma troca de RPC.
4. **Exportação** — página imprimível `/pacientes/[id]/exportar` e download JSON `/pacientes/[id]/exportar/json` com cadastro, anamnese e retornos, sessões (com anotações), responsáveis financeiros (nome e vínculo), cobranças, recebimentos, recibos e histórico de ciência; só dados daquele paciente.
5. **Registro** — tabela append-only `EventoTitular` (`paciente_id`, `tipo` = `exportacao` | `anonimizacao`, `registrado_em`, `registrado_por`); RLS de leitura pelo dono; escrita só por RPC (`registrar_exportacao_paciente`, e `anonimizar_paciente` registra o próprio evento). A linha não usa cascade (paciente nunca é apagado nesse fluxo).
6. **Tela** — bloco "Dados e guarda" na aba Dados: situação, link "Exportar dados do paciente", botão "Anonimizar" quando `anonimizavel`. `excluirPaciente` recusa com mensagem clara se houver anamnese.

## Riscos
Quem chamar a API direto com token de dono ainda pode apagar paciente que só tenha anamnese (sem trigger por causa dos smokes que limpam dados). Aceito; anotado no PR.
