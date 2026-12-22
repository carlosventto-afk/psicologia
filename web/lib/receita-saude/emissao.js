// Criação, envio e cancelamento de recibos do Receita Saúde pela Rebots (só servidor).
//
// Estados de ReciboReceitaSaude: fila -> processando -> emitido | erro; emitido ->
// cancelando -> cancelado (ou de volta a emitido se o cancelamento falhar). O resultado
// final chega por callback (a Rebots responde "aceito" na hora e emite depois), então
// aqui `processando` e `cancelando` são estados de espera.
//
// Concorrência: toda transição é um UPDATE condicional (compare-and-swap no status e no
// contador de tentativas) e quem perde a corrida desiste. A reivindicação acontece ANTES
// de chamar a Rebots, porque no sandbox o callback pode chegar durante a própria chamada;
// por isso as voltas de estado depois da chamada também são condicionais, para nunca
// pisar num resultado que o callback já gravou. Dois recibos para o mesmo
// (recebimento, paciente) são impedidos pelo índice único parcial recibo_ocupa_lugar
// (violação = 23505). A coluna updated_at não tem gatilho: todo UPDATE a grava.
//
// Imports relativos, para rodar sob `node --test` sem o alias "@/".

import { agruparEmRecibos } from "./agrupamento.js";
import { dataBrasilia } from "./consumo.js";
import { cpfComDigitosValidos, montarDescricao, validarRecibo } from "./validacao.js";

const TABELA = "ReciboReceitaSaude";
// A Rebots já tem esse receipt_id: o resultado virá pelo callback, como se tivesse aceitado.
const CODIGO_JA_RECEBIDO = "RECEIPT_ERROR_023";
const MOTIVO_CPF_EMISSOR = "CPF do emissor ausente ou inválido";

const agora = () => new Date().toISOString();

// UPDATE condicional: só altera se a linha ainda estiver como em `quando`. Devolve true
// quando este chamador ganhou (uma linha alterada).
async function atualizarSe(supabase, reciboId, quando, campos) {
  let consulta = supabase.from(TABELA).update({ ...campos, updated_at: agora() }).eq("id", reciboId);
  for (const [coluna, valor] of Object.entries(quando)) consulta = consulta.eq(coluna, valor);
  const { data, error } = await consulta.select("id");
  return !error && (data?.length ?? 0) > 0;
}

function lerRecibo(supabase, reciboId) {
  return supabase.from(TABELA).select("*").eq("id", reciboId).maybeSingle();
}

async function lerEmissor(supabase, owner) {
  const { data } = await supabase.from("ReceitaSaudeEmissor").select("*").eq("owner", owner).maybeSingle();
  return data ?? null;
}

// O cliente da Rebots não lança, por contrato. Se lançar, é falha passageira: repetir é
// seguro, porque o receipt_id repetido volta como RECEIPT_ERROR_023.
async function chamarRebots(chamada) {
  try {
    return await chamada();
  } catch {
    return { ok: false, tipo: "temporario", status: 0, codigo: null, mensagem: "Falha inesperada ao chamar a Rebots." };
  }
}

// Dia ("YYYY-MM-DD", em Brasília) em que a emissão foi ligada; null se não houver.
function diaDeAtivacao(emissor) {
  if (!emissor?.ativado_em) return null;
  try {
    return dataBrasilia(emissor.ativado_em);
  } catch {
    return null;
  }
}

// Desfaz um recibo recém-criado: devolve as linhas ao que apontavam antes (a FK não deixa
// apagar o recibo com linhas apontando para ele) e apaga o recibo, se ainda estiver em fila.
async function desfazerRecibo(supabase, reciboId, voltarPara) {
  await supabase.from("RecebimentoSessao").update({ recibo_receita_saude: voltarPara }).eq("recibo_receita_saude", reciboId);
  await supabase.from(TABELA).delete().eq("id", reciboId).eq("status", "fila");
}

// Valida o grupo, insere o recibo em fila (com o snapshot do pagador) e aponta as linhas
// do grupo para ele. `deId` é o recibo a que as linhas apontam agora (null = livres).
// Devolve { id } | { duplicado: true } | { motivo }.
async function gravarRecibo(supabase, { owner, grupo, ambiente, cpfEmissor, hoje, deId }) {
  const descricao = montarDescricao(grupo.datasAtendimento);
  const validacao = validarRecibo({ ...grupo, descricao }, { cpfEmissor, hoje });
  if (!validacao.ok) return { motivo: validacao.motivo };

  const { data: criado, error } = await supabase
    .from(TABELA)
    .insert({
      owner,
      recebimento: grupo.recebimentoId,
      paciente: grupo.pacienteId,
      cpf_pagador: grupo.cpfPagador,
      cpf_beneficiario: grupo.cpfBeneficiario,
      pagador_nome: grupo.pagadorNome,
      pagador_email: grupo.pagadorEmail,
      pagador_telefone: grupo.pagadorTelefone,
      valor: grupo.valor,
      data_pagamento: grupo.dataPagamento,
      descricao,
      ambiente,
      status: "fila",
    })
    .select("id")
    .single();
  if (error?.code === "23505") return { duplicado: true };
  if (error || !criado) return { motivo: `Não foi possível criar o recibo: ${error?.message ?? "sem resposta do banco"}` };

  let vinculo = supabase.from("RecebimentoSessao").update({ recibo_receita_saude: criado.id }).in("id", grupo.linhaIds);
  vinculo = deId == null ? vinculo.is("recibo_receita_saude", null) : vinculo.eq("recibo_receita_saude", deId);
  const { data: ligadas, error: erroVinculo } = await vinculo.select("id");
  if (erroVinculo || (ligadas?.length ?? 0) !== grupo.linhaIds.length) {
    await desfazerRecibo(supabase, criado.id, deId ?? null);
    return { motivo: "Não foi possível ligar o recibo às linhas de pagamento; o recibo não foi criado." };
  }
  return { id: criado.id };
}

// Cria os recibos (em fila) dos pagamentos elegíveis do profissional. `deps.listarLinhas`
// já vem presa ao dono. Grupo inválido não insere nada e vira pendência (a Rebots nunca é
// chamada aqui).
export async function criarRecibosElegiveis(supabase, owner, { hoje, ambiente, listarLinhas, emissor }) {
  const criados = [];
  const pendencias = [];
  const semGrupo = (motivo) => ({ criados, pendencias: [{ recebimentoId: null, pacienteId: null, motivo }] });

  // validarRecibo não confere o emissor quando o CPF falta: barrar antes.
  if (!cpfComDigitosValidos(emissor?.cpf_emissor)) return semGrupo(MOTIVO_CPF_EMISSOR);
  const desdeData = diaDeAtivacao(emissor);
  if (!desdeData) return semGrupo("A emissão automática ainda não foi ativada para este emissor (sem data de ativação).");

  const linhas = await listarLinhas({ dataInicio: desdeData, dataFim: hoje });
  const { grupos } = agruparEmRecibos(linhas, { desdeData });

  for (const grupo of grupos) {
    const r = await gravarRecibo(supabase, { owner, grupo, ambiente, cpfEmissor: emissor.cpf_emissor, hoje, deId: null });
    if (r.id) criados.push(r.id);
    else if (r.motivo) {
      pendencias.push({ recebimentoId: grupo.recebimentoId, pacienteId: grupo.pacienteId, motivo: r.motivo });
    }
  }
  return { criados, pendencias };
}

// Envia à Rebots um recibo em fila. "enviado": a Rebots recebeu (resultado por callback);
// "pulado": não era a hora ou outro processo pegou; "erro": recusa definitiva; "adiado":
// falha passageira, o recibo volta para a fila e a varredura repete.
// Não confere `emissao_automatica`: quem chama decide se envia (o botão Emitir envia mesmo
// com a chave desligada).
export async function enviarRecibo(supabase, cliente, reciboId) {
  const { data: recibo } = await lerRecibo(supabase, reciboId);
  if (!recibo || recibo.status !== "fila") return "pulado";

  // O recebimento foi excluído (on delete set null): o recibo nunca deve ser enviado.
  if (recibo.recebimento == null) {
    const marcou = await atualizarSe(
      supabase,
      reciboId,
      { status: "fila" },
      { status: "erro", erro_codigo: null, erro_mensagem: "O recebimento deste recibo foi excluído.", erro_reenviavel: false },
    );
    return marcou ? "erro" : "pulado";
  }

  const emissor = await lerEmissor(supabase, recibo.owner);
  const pronto =
    emissor?.modo === "rebots" &&
    emissor.issuer_code &&
    emissor.emissor_ativo_em &&
    emissor.emissor_ambiente === recibo.ambiente &&
    !emissor.bloqueio_codigo;
  if (!pronto) return "pulado";

  const tentativa = Number(recibo.tentativas_envio ?? 0);
  const reivindicou = await atualizarSe(
    supabase,
    reciboId,
    { status: "fila", tentativas_envio: tentativa },
    { status: "processando", tentativas_envio: tentativa + 1 },
  );
  if (!reivindicou) return "pulado";

  const resultado = await chamarRebots(() =>
    cliente.emitir({
      issuerCode: emissor.issuer_code,
      receiptId: recibo.id,
      payer: recibo.cpf_pagador,
      beneficiary: recibo.cpf_beneficiario,
      amount: Number(recibo.valor),
      date: recibo.data_pagamento,
      description: recibo.descricao,
    }),
  );
  if (resultado.ok || (resultado.tipo === "conflito" && resultado.codigo === CODIGO_JA_RECEBIDO)) return "enviado";

  // Só mexe se o recibo ainda é desta tentativa: o callback do sandbox pode já ter gravado.
  const destaTentativa = { status: "processando", tentativas_envio: tentativa + 1 };
  if (resultado.tipo === "temporario" || resultado.tipo === "auth") {
    await atualizarSe(supabase, reciboId, destaTentativa, { status: "fila" });
    return "adiado";
  }
  await atualizarSe(supabase, reciboId, destaTentativa, {
    status: "erro",
    erro_codigo: resultado.codigo ?? null,
    erro_mensagem: resultado.mensagem,
    erro_reenviavel: false,
  });
  return "erro";
}

// Pede à Rebots o cancelamento de um recibo emitido. Em caso de sucesso o recibo fica
// `cancelando` até o callback; qualquer falha o devolve a `emitido` com `ultimo_erro`.
export async function cancelarRecibo(supabase, cliente, reciboId, motivo) {
  const { data: recibo } = await lerRecibo(supabase, reciboId);
  if (!recibo) return { ok: false, mensagem: "Recibo não encontrado." };
  if (recibo.status !== "emitido") return { ok: false, mensagem: "Só é possível cancelar um recibo emitido." };

  const emissor = await lerEmissor(supabase, recibo.owner);
  if (!emissor?.issuer_code || emissor.emissor_ambiente !== recibo.ambiente) {
    return { ok: false, mensagem: "O emissor deste recibo não está ativo no ambiente em que ele foi emitido." };
  }

  const tentativa = Number(recibo.tentativas_cancelamento ?? 0);
  const reivindicou = await atualizarSe(
    supabase,
    reciboId,
    { status: "emitido", tentativas_cancelamento: tentativa },
    { status: "cancelando", tentativas_cancelamento: tentativa + 1, motivo_cancelamento: motivo },
  );
  if (!reivindicou) return { ok: false, mensagem: "Este recibo já está sendo cancelado ou mudou de estado." };

  const resultado = await chamarRebots(() =>
    cliente.cancelar({ issuerCode: emissor.issuer_code, receiptId: recibo.id, reason: motivo }),
  );
  if (resultado.ok) return { ok: true };

  await atualizarSe(
    supabase,
    reciboId,
    { status: "cancelando", tentativas_cancelamento: tentativa + 1 },
    { status: "emitido", ultimo_erro: resultado.mensagem, motivo_cancelamento: null },
  );
  return { ok: false, mensagem: resultado.mensagem };
}

// Erro corrigível (com erro_reenviavel) volta para a fila com o mesmo receipt_id.
export function reenviarCorrigido(supabase, reciboId) {
  return atualizarSe(
    supabase,
    reciboId,
    { status: "erro", erro_reenviavel: true },
    { status: "fila", erro_codigo: null, erro_mensagem: null, erro_reenviavel: false },
  );
}

// "Emitir de novo": de um recibo em erro definitivo ou cancelado cria OUTRO recibo (id
// novo). Relê as linhas ATUAIS do recibo antigo e revalida, para valer o CPF que o
// profissional corrigiu no cadastro (o snapshot antigo reenviaria o mesmo erro).
// Clique duplo: o segundo insert bate no índice único e devolve { novoId: null }.
export async function emitirDeNovo(supabase, reciboId, { listarLinhas, hoje, emissor, ambiente }) {
  const recusa = (motivo) => ({ novoId: null, motivo });

  const { data: antigo } = await lerRecibo(supabase, reciboId);
  if (!antigo) return recusa("Recibo não encontrado.");
  const refazivel = antigo.status === "cancelado" || (antigo.status === "erro" && !antigo.erro_reenviavel);
  if (!refazivel) return recusa("Só é possível emitir de novo um recibo cancelado ou com erro que não pode ser reenviado.");
  if (emissor?.owner !== antigo.owner) return recusa("O emissor informado não é o dono deste recibo.");
  if (antigo.recebimento == null) return recusa("O recebimento deste recibo foi excluído.");
  if (!cpfComDigitosValidos(emissor.cpf_emissor)) return recusa(MOTIVO_CPF_EMISSOR);

  const dia = antigo.data_pagamento;
  const linhas = await listarLinhas({ dataInicio: dia, dataFim: dia });
  // As linhas do antigo contam como livres: reciboId e jaGerado (já em arquivo) não valem.
  const livres = linhas
    .filter((l) => l.reciboId != null && Number(l.reciboId) === Number(antigo.id))
    .map((l) => ({ ...l, reciboId: null, jaGerado: null }));
  const { grupos } = agruparEmRecibos(livres, { desdeData: "0000-01-01" });
  const grupo = grupos.find(
    (g) => Number(g.recebimentoId) === Number(antigo.recebimento) && Number(g.pacienteId) === Number(antigo.paciente),
  );
  if (!grupo) return recusa("Não há mais linhas de pagamento ligadas a este recibo.");

  const r = await gravarRecibo(supabase, {
    owner: antigo.owner,
    grupo,
    ambiente,
    cpfEmissor: emissor.cpf_emissor,
    hoje,
    deId: antigo.id,
  });
  if (r.id) return { novoId: r.id };
  return recusa(r.motivo ?? "Já existe um recibo ocupando este pagamento.");
}
