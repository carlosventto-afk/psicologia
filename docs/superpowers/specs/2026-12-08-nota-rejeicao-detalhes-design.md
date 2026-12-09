# Detalhes da rejeição da NFS-e — desenho (curto)

**Data:** 2026-12-08 · **Tamanho:** mudança pequena (telas + uma rota de download, sem migration)

## Por quê
Na nota 13 (E1235, 08/12/2026) a tela mostrou só "Rejeitada: Estrutura do XML inválida". A causa real
estava no `complemento` da SEFIN (finNFSe inválido), que não aparece em lugar nenhum. A tela
Notas Fiscais mostra só o título; a da cobrança, título + explicação. O dono teve que ir ao banco.

## Objetivos
- Linha da nota rejeitada mostra, para a psicóloga: título + explicação + "O que fazer" (acao_sugerida)
  de **cada** erro.
- Botão "Mais detalhes" (abre/fecha na página, `<details>`) com: código, tentativa, data/hora,
  mensagem original da SEFIN (`descricao_original` + `complemento`) e link "Baixar XML enviado".
- Igual nas duas telas (Notas Fiscais e cobrança): um componente só.
- Pendentes de resultado incerto também ganham "Mais detalhes" (mesmos dados).

## Não-objetivos
- Esconder ou agrupar tentativas rejeitadas (o dono pediu para manter).
- Reenviar com o mesmo número.
- Mexer no download atual (`/api/notas-fiscais/download`).

## Abordagens
1. **Escolhida:** `<details>` no componente compartilhado + rota nova só para o XML enviado
   (`xml_dps`) de nota rejeitada/pendente. Não toca no download sensível.
2. Página própria por nota: mais trabalho para pouca informação.
3. Novo `formato` na rota de download existente: mexe no que funciona (nomes, PDF, bloco).

## Decisões de construção (minhas)
- Rota: `GET /api/notas-fiscais/xml-enviado?id=N`, autenticada, RLS do usuário; 404 se a nota não for
  rejeitada/pendente ou não tiver `xml_dps`. Arquivo `DPS-<serie>-<numero>-enviada.xml`, `attachment`, `no-store`.
- `erros` antigos podem não ter `complemento`/`descricao_original`/`acao_sugerida`: omitir o que faltar;
  sem `erros`, cair no `ultimo_erro`.
- Data/hora = `created_at` em São Paulo (`formatarDataHoraSaoPaulo`).
