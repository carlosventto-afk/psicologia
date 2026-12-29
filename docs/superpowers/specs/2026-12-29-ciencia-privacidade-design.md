# Ciência da privacidade pelo paciente — design (entrega 2 de 3)

Aprovado pelo dono em 2026-12-29 ("aprovado, siga com A e o botão manual").

## Intenção
Registrar que o paciente (ou o responsável legal) foi informado e está ciente da Política de Privacidade (LGPD arts. 9º e 18, transparência). **Só registra: não bloqueia agente de WhatsApp, cobrança nem nenhum outro fluxo.** A base legal do tratamento clínico segue sendo a tutela da saúde (art. 11, II, f); a ciência não é o que autoriza o tratamento.

## Não objetivos
Bloquear qualquer fluxo por falta de ciência; revogação (entrega 3); guardar IP/user agent (coletar menos dado pessoal); link próprio só de ciência (abordagem B, fica para depois).

## Abordagens consideradas
- **A (escolhida):** checkbox obrigatório no envio da proposta do link "completar cadastro" + botão manual na ficha para quem não usa o link. Reaproveita o fluxo existente.
- B: link próprio só de ciência. Cobre antigos sem anamnese, mas cria segundo fluxo.
- C: só registro manual. Prova fraca (declaração unilateral).

## Desenho
- Tabela `CienciaPrivacidade` (append-only): `id`, `paciente_id` (FK, cascade), `versao_texto`, `metodo` (`link`|`manual`), `declarante` (`proprio`|`responsavel`), `nome_declarante` (obrigatório se `responsavel`), `registrado_em`, `registrado_por` (uuid do profissional; nulo no `link`). RLS: select só pelo dono do paciente (e admin); sem policy de insert/update/delete — escrita só pelas RPCs.
- `enviar_proposta_completar_cadastro` ganha `p_ciencia jsonb` (obrigatório): rejeita com `CIENCIA_OBRIGATORIA` se faltar ciência, versão ou, para responsável, o nome; grava a ciência na mesma transação da proposta.
- Nova RPC `registrar_ciencia_manual(p_paciente_id, p_versao, p_declarante, p_nome)` para o profissional dono (security definer, checa dono ou admin), método `manual`.
- A versão do texto vem do servidor (`VERSAO_TEXTO`), nunca do navegador.
- Estado (função pura `statusCiencia`): `pendente` (nenhum registro), `ciente` (último registro na versão atual), `versao_anterior` (último registro em versão diferente).
- Tela do paciente (aba Dados): selo com o estado, data, método e declarante, mais o botão "Registrar ciência (colhida em sessão)".
- Formulário do link: bloco com aviso resumido, link para `/privacidade`, escolha "por mim mesmo / como responsável legal" (+ nome) e checkbox obrigatório.

## Risco de implantação
A assinatura da RPC muda: entre aplicar a migration e implantar o app, o envio do link falha (mensagem genérica). Janela curta; link é de uso raro. Aplicar a migration imediatamente antes do deploy.

## Entregue ao construtor
Textos exatos do aviso e estilos seguem os padrões das telas existentes.
