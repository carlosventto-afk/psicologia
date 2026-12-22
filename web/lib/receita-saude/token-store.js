// Armazém do token da API da Rebots, na tabela "ReceitaSaudeToken" (1 linha por
// ambiente: sandbox | producao).
//
// A Rebots só admite UM token ativo: pedir um novo revoga o anterior (o antigo passa a
// responder 401 AUTH_ERROR_004). Por isso a renovação precisa ser serializada entre
// chamadas concorrentes e entre instâncias do servidor, e o banco é o ponto comum:
//   - `renovando_ate` é a reserva de renovação (quem a ganhar chama /auth/token);
//   - quem perde espera o token mudar e o relê (aguardarOutraRenovacao);
//   - a reserva tem dono: cada armazém lembra o instante exato que gravou em
//     `renovando_ate` e só grava o token / solta a reserva se a linha ainda traz esse
//     mesmo instante. Quem perdeu a reserva por vencimento (e viu outro tomá-la) não pode
//     soltá-la nem gravar por cima, senão um terceiro renovaria em paralelo e um token
//     novo revogaria o do outro (AUTH_ERROR_004).
//
// Só código de servidor, com o client de chave de serviço: a tabela é deny-all para
// anon/authenticated. Nunca registra nem devolve o token em mensagens de erro.

const TABELA = "ReceitaSaudeToken";
const INTERVALO_ESPERA_MS = 250;
const LIMITE_ESPERA_MS = 10_000;

function erroDeBanco(acao, erro) {
  // Só o código: a mensagem do banco pode trazer valores de colunas.
  return new Error(`Falha ao ${acao} (${TABELA}, código ${erro.code ?? "desconhecido"}).`);
}

// supabase: client com a chave de serviço (ou o fake dos testes).
// opcoes.agora: relógio injetável, só para os testes.
export function criarArmazemDeToken(supabase, ambiente, { agora = () => new Date() } = {}) {
  // Instante (ISO) que ESTE armazém gravou em renovando_ate ao ganhar a reserva; null se
  // não detém nenhuma. Vive na instância: um armazém por cliente da Rebots, e a reserva
  // (30 s) é maior que o timeout da chamada (20 s), então não há duas reservas dele ao mesmo tempo.
  let minhaReserva = null;

  // Cria a linha do ambiente se ainda não existir. O insert que perde a corrida contra
  // outro (23505, chave duplicada) é justamente o resultado esperado e é ignorado.
  async function garantirLinha() {
    const { error } = await supabase.from(TABELA).insert({ ambiente });
    if (error && error.code !== "23505") throw erroDeBanco("criar a linha do token", error);
  }

  async function ler() {
    const { data, error } = await supabase.from(TABELA).select("token").eq("ambiente", ambiente).maybeSingle();
    if (error) throw erroDeBanco("ler o token", error);
    return data?.token ?? null;
  }

  // Duas atualizações condicionais atômicas (nunca ler-e-depois-escrever): primeiro a
  // reserva livre (renovando_ate nulo) e, se não pegou linha, a reserva vencida
  // (renovando_ate no passado). Só quem recebe a linha de volta ganhou.
  async function tentarReservarRenovacao(segundos) {
    await garantirLinha();
    const agoraData = agora();
    const ate = new Date(agoraData.getTime() + segundos * 1000).toISOString();

    const livre = await supabase
      .from(TABELA)
      .update({ renovando_ate: ate })
      .eq("ambiente", ambiente)
      .is("renovando_ate", null)
      .select("ambiente");
    if (livre.error) throw erroDeBanco("reservar a renovação do token", livre.error);
    if (livre.data.length > 0) {
      minhaReserva = ate;
      return true;
    }

    const vencida = await supabase
      .from(TABELA)
      .update({ renovando_ate: ate })
      .eq("ambiente", ambiente)
      .lt("renovando_ate", agoraData.toISOString())
      .select("ambiente");
    if (vencida.error) throw erroDeBanco("reservar a renovação do token", vencida.error);
    if (vencida.data.length > 0) {
      minhaReserva = ate;
      return true;
    }
    return false;
  }

  // Guarda o token novo e solta a reserva no mesmo update, mas SÓ se a reserva ainda é
  // desta instância. Devolve { gravado: true, token } quando gravou; quando a reserva se
  // perdeu (venceu e outro a tomou, ou nunca foi nossa) não grava nada e devolve
  // { gravado: false, token } com o token guardado, relido do banco (null se não houver),
  // para quem chamou usar o que o dono atual da reserva gravou.
  async function gravar(token) {
    const reserva = minhaReserva;
    if (reserva !== null) {
      const { data, error } = await supabase
        .from(TABELA)
        .update({ token, obtido_em: agora().toISOString(), renovando_ate: null })
        .eq("ambiente", ambiente)
        .eq("renovando_ate", reserva)
        .select("ambiente");
      // Em erro de banco a reserva continua anotada: quem chamou ainda pode tentar soltá-la.
      if (error) throw erroDeBanco("gravar o token", error);
      minhaReserva = null; // a reserva acaba aqui, gravando ou não
      if (data.length > 0) return { gravado: true, token };
    }
    return { gravado: false, token: await ler() };
  }

  // Solta a reserva sem trocar o token (renovação que falhou ou que não foi preciso),
  // só se ainda for a desta instância. Devolve true se soltou, false se não era (mais) dela.
  async function liberarReserva() {
    const reserva = minhaReserva;
    if (reserva === null) return false;
    const { data, error } = await supabase
      .from(TABELA)
      .update({ renovando_ate: null })
      .eq("ambiente", ambiente)
      .eq("renovando_ate", reserva)
      .select("ambiente");
    if (error) throw erroDeBanco("liberar a reserva de renovação", error);
    minhaReserva = null;
    return data.length > 0;
  }

  // Quem perdeu a reserva espera (poll curto, até ~10 s) o token mudar e devolve o novo.
  // Devolve null se não mudou: porque o tempo acabou ou porque quem renovava soltou a
  // reserva sem gravar token (falhou), caso em que não há por que esperar mais.
  async function aguardarOutraRenovacao(tokenAntigo, esperar) {
    for (let esperado = 0; ; esperado += INTERVALO_ESPERA_MS) {
      const { data, error } = await supabase
        .from(TABELA)
        .select("token, renovando_ate")
        .eq("ambiente", ambiente)
        .maybeSingle();
      if (error) throw erroDeBanco("aguardar a renovação do token", error);

      const atual = data?.token ?? null;
      if (atual && atual !== tokenAntigo) return atual;

      const reservaAtiva = data?.renovando_ate && Date.parse(data.renovando_ate) > agora().getTime();
      if (!reservaAtiva || esperado >= LIMITE_ESPERA_MS) return null;

      await esperar(INTERVALO_ESPERA_MS);
    }
  }

  return { ler, tentarReservarRenovacao, gravar, liberarReserva, aguardarOutraRenovacao };
}
