# "Cancelar esta e todas as futuras" contava de hoje, não da sessão escolhida

**Achado em:** 2026-12-03, por relato de uso: o botão "não exclui nem a sessão atual nem as futuras".

**Causa:** `cancelarSessao` chamava `cancelarRecorrencia`, que apaga só o que tem data de hoje em diante. Partindo de uma sessão passada, a própria sessão ficava; partindo de uma futura, as anteriores a ela também sumiam.

**Correção:** `cancelarRecorrencia(id, { desde })` vale da data da sessão escolhida. Sem `desde` (tela de Recorrências) continua valendo de hoje. É a mesma regra que a remarcação "esta e todas as futuras" já usava.

**Lição:** toda ação "esta e as futuras" se mede pela data da sessão escolhida. Testar também partindo de uma sessão passada e de uma no meio da série.

**Visto junto:** a classe `btn-secondary` nunca existiu e três botões apareciam como texto solto. Classe CSS sem definição não dá erro em build nem em lint; `web/lib/classes-de-botao.test.mjs` passa a reprovar.

**Em aberto:** o "hoje" de `cancelarRecorrencia` é a data em UTC; depois das 21h de Brasília, o botão da tela de Recorrências já não apaga a sessão do próprio dia.
