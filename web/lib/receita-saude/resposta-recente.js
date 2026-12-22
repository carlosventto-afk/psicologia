// Qual resposta de ação mostrar quando uma tela tem várias ações com `useActionState` separados
// (puro, testado; roda no navegador, por isso sem imports do servidor).
//
// Cada `useActionState` guarda o ÚLTIMO resultado da sua própria ação. Mostrar os dois ao mesmo
// tempo deixa a tela dizendo "Emissor ativado." e "Emissor desativado." juntos. Aqui cada resposta
// leva o instante em que terminou, e a tela mostra só a mais recente.

/**
 * Envolve uma ação de formulário (`(estadoAnterior, formData) => Promise<resultado>`) para que o
 * resultado leve `momento`, o instante em que ela terminou.
 * @param {(anterior: object, formData: FormData) => Promise<object|undefined>} acao
 * @param {() => number} [agora] relógio (só os testes trocam)
 */
export function comMomento(acao, agora = Date.now) {
  return async (anterior, formData) => ({ ...(await acao(anterior, formData)), momento: agora() });
}

const momentoDe = (resposta) => resposta?.momento ?? 0;

/**
 * A resposta da ação que terminou por último. Sem nenhuma resposta (estados iniciais, sem
 * `momento`) devolve a primeira, que não tem nada a mostrar.
 * @param {...(object|null|undefined)} respostas
 */
export function maisRecente(...respostas) {
  let escolhida = respostas[0];
  for (const resposta of respostas.slice(1)) {
    if (momentoDe(resposta) > momentoDe(escolhida)) escolhida = resposta;
  }
  return escolhida;
}
