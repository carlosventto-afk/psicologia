// Armazém do token da API da Rebots, na tabela "ReceitaSaudeToken" (1 linha por
// ambiente: sandbox | producao).
//
// A Rebots só admite UM token ativo: pedir um novo revoga o anterior (o antigo passa a
// responder 401 AUTH_ERROR_004). Por isso a renovação precisa ser serializada entre
// chamadas concorrentes e entre instâncias do servidor, e o banco é o ponto comum:
//   - `renovando_ate` é a reserva de renovação (quem a ganhar chama /auth/token);
//   - quem perde espera o token mudar e o relê (aguardarOutraRenovacao).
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
    if (livre.data.length > 0) return true;

    const vencida = await supabase
      .from(TABELA)
      .update({ renovando_ate: ate })
      .eq("ambiente", ambiente)
      .lt("renovando_ate", agoraData.toISOString())
      .select("ambiente");
    if (vencida.error) throw erroDeBanco("reservar a renovação do token", vencida.error);
    return vencida.data.length > 0;
  }

  // Guarda o token novo e solta a reserva no mesmo update.
  async function gravar(token) {
    await garantirLinha();
    const { error } = await supabase
      .from(TABELA)
      .update({ token, obtido_em: agora().toISOString(), renovando_ate: null })
      .eq("ambiente", ambiente);
    if (error) throw erroDeBanco("gravar o token", error);
  }

  // Solta a reserva sem trocar o token (renovação que falhou ou que não foi preciso).
  async function liberarReserva() {
    const { error } = await supabase.from(TABELA).update({ renovando_ate: null }).eq("ambiente", ambiente);
    if (error) throw erroDeBanco("liberar a reserva de renovação", error);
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
