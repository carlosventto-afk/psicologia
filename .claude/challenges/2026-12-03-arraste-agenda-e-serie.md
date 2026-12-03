# Arrastar na Agenda: o `dragAndDrop` do Playwright não começa o arraste, e a série ficava para trás

**Achado em:** 2026-12-03, ao implementar o arrastar-e-soltar da visão Semana (`feat/agenda-arrastar`).

## 1. `page.dragAndDrop` falha em silêncio quando precisa rolar até o destino

**Sintoma:** um cenário do smoke falhava sempre, os outros não. Nenhum `dragstart` era disparado; o navegador registrava só `mousedown`, um `mousemove` já no destino, `mouseup` e `click`. O `dragAndDrop` não lança erro.

**Causa:** o Playwright rola a página para o destino entre o `mousedown` e o primeiro `mousemove`, e nesse caso o Chrome não inicia o arraste nativo (HTML5).

**O que foi feito:** o smoke repete o gesto de uma pessoa: `hover` na origem, `mouse.down`, alguns pixels de movimento, só então `hover` no destino (duas vezes) e `mouse.up`. Ver `arrastar` em `web/scripts/smoke-agenda-arraste.mjs`.

**Lição:** para HTML5 drag-and-drop, escrever o gesto com `page.mouse`. Antes de suspeitar do código da tela, registrar `mousedown`/`dragstart`/`drop` no `document`.

## 2. Alterar a série mexia só nas sessões já criadas

**Sintoma:** depois de "aplicar a todas as futuras", semanas mais tarde apareciam sessões no dia e horário antigos.

**Causa:** `Recorrencia.horario` e `Recorrencia.gerado_ate` (o cursor de onde saem as próximas sessões) não eram atualizados.

**Lição:** toda alteração em massa de sessões de uma série precisa atualizar também o registro da série (`ajusteDaSerie` em `web/lib/agenda-arraste.js`).

**Dados já afetados:** as séries que tinham ficado divergentes em produção foram acertadas no banco em 2026-12-03 (a correção no código não conserta o que já foi gravado).

## 3. Série mensal no dia 29, 30 ou 31 não voltava ao dia original (corrigido, item 45)

**Sintoma:** uma série mensal do dia 29 gerou fevereiro no dia 28; as próximas sairiam no dia 28 para sempre.

**Causa:** `calcularProximaData` tirava o dia do mês da última data gerada, não do dia original da série. Um mês curto reduzia o dia e a redução se acumulava. A mesma função gera as despesas recorrentes.

**Como achar:** comparar, em cada série ativa, o dia e a hora predominantes das sessões futuras com `gerado_ate` e `horario` do registro (a mesma varredura que acha o problema 2).

**Correção:** o dia da série é o de `data_inicio` (`web/lib/recorrencia-datas.js`). Quem remarcar a série mensal precisa atualizar `data_inicio` junto, senão um mês curto devolve o dia antigo.
