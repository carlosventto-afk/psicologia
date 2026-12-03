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
