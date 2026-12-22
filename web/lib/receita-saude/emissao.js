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
// Erros de banco: nunca viram "sem linha". Os auxiliares de leitura e de UPDATE lançam
// ErroDeBanco (só com o código do banco: a mensagem pode trazer valores de colunas) e cada
// operação decide o que fazer, sempre deixando o recibo num estado repetível: no envio, o
// resultado é "adiado" (nunca "erro" definitivo por causa do banco) e o erro vai para o
// log com o prefixo [receita-saude/emissao], sem payload nem token.
//
// Imports relativos, para rodar sob `node --test` sem o alias "@/".

import { paraCentavos } from "../cobranca.js";
import { agruparEmRecibos } from "./agrupamento.js";
import { dataBrasilia } from "./consumo.js";
import { cpfComDigitosValidos, montarDescricao, validarRecibo } from "./validacao.js";

const TABELA = "ReciboReceitaSaude";
// A Rebots já tem esse receipt_id: o resultado virá pelo callback, como se tivesse aceitado.
const CODIGO_JA_RECEBIDO = "RECEIPT_ERROR_023";
const MOTIVO_CPF_EMISSOR = "CPF do emissor ausente ou inválido";
const MOTIVO_PAGAMENTO_MUDOU = "O pagamento mudou depois de o recibo ser criado; use Emitir de novo";

const EMISSORES = "ReceitaSaudeEmissor";
const PREFIXO_LOG = "[receita-saude/emissao]";
const TENTAR_DE_NOVO = "Não foi possível consultar o recibo agora. Tente novamente em instantes.";

const agora = () => new Date().toISOString();

// Falha do banco (distinta de "não há linha"). Só o código, nunca a mensagem do banco.
class ErroDeBanco extends Error {
  constructor(acao, tabela, erro) {
    super(`Falha ao ${acao} (${tabela}, código ${erro?.code ?? "desconhecido"}).`);
    this.name = "ErroDeBanco";
    this.code = erro?.code ?? null;
  }
}

function registrarErro(contexto, erro) {
  console.error(`${PREFIXO_LOG} ${contexto} (código ${erro?.code ?? "desconhecido"}).`);
}

// UPDATE condicional: só altera se a linha ainda estiver como em `quando`. Devolve true
// quando este chamador ganhou (uma linha alterada), false quando outro chegou antes.
// Lança ErroDeBanco se o banco falhar (o resultado, nesse caso, é desconhecido).
async function atualizarSe(supabase, reciboId, quando, campos) {
  let consulta = supabase.from(TABELA).update({ ...campos, updated_at: agora() }).eq("id", reciboId);
  for (const [coluna, valor] of Object.entries(quando)) consulta = consulta.eq(coluna, valor);
  const { data, error } = await consulta.select("id");
  if (error) throw new ErroDeBanco("atualizar o recibo", TABELA, error);
  return (data?.length ?? 0) > 0;
}

// O recibo, ou null se não existe. Lança ErroDeBanco se o banco falhar.
async function lerRecibo(supabase, reciboId) {
  const { data, error } = await supabase.from(TABELA).select("*").eq("id", reciboId).maybeSingle();
  if (error) throw new ErroDeBanco("ler o recibo", TABELA, error);
  return data ?? null;
}

// O emissor, ou null se não existe. Lança ErroDeBanco se o banco falhar.
async function lerEmissor(supabase, owner) {
  const { data, error } = await supabase.from(EMISSORES).select("*").eq("owner", owner).maybeSingle();
  if (error) throw new ErroDeBanco("ler o emissor", EMISSORES, error);
  return data ?? null;
}

// O pagamento de um recibo ainda é o do snapshot? (R26) Relê as linhas de pagamento ligadas ao
// recibo (a soma de valor_aplicado, em centavos) e a data do recebimento e compara com o `valor`
// e a `data_pagamento` do recibo. Os gatilhos do banco só travam o pagamento de um recibo em
// processando/emitido/cancelando; um recibo parado em fila ou em erro reenviável (por exemplo
// bloqueado pelo código 31 por dias) guarda valores velhos. Sem linha, ou sem o recebimento, também
// não confere. Lança ErroDeBanco se o banco falhar (então nada se sabe sobre o pagamento).
async function pagamentoConfereComRecibo(supabase, recibo) {
  const { data: linhas, error } = await supabase
    .from("RecebimentoSessao")
    .select("id, valor_aplicado")
    .eq("recibo_receita_saude", recibo.id);
  if (error) throw new ErroDeBanco("reler os pagamentos do recibo", "RecebimentoSessao", error);
  if (!linhas?.length) return false;
  const centavos = linhas.reduce((soma, l) => soma + paraCentavos(l.valor_aplicado), 0);
  if (centavos !== paraCentavos(recibo.valor)) return false;

  const { data: recebimento, error: erroRecebimento } = await supabase
    .from("Recebimento")
    .select("id, data_recebimento")
    .eq("id", recibo.recebimento)
    .maybeSingle();
  if (erroRecebimento) throw new ErroDeBanco("reler o recebimento do recibo", "Recebimento", erroRecebimento);
  return recebimento != null && String(recebimento.data_recebimento) === String(recibo.data_pagamento);
}

// Devolve à fila um recibo que esta tentativa reivindicou (a Rebots não o aceitou, ou o erro
// não pôde ser gravado). Nunca lança: se o banco falhar o recibo fica em `processando`
// (o alerta de recibo parado pega) e o motivo vai para o log.
async function devolverParaFila(supabase, reciboId, destaTentativa, contexto) {
  try {
    await atualizarSe(supabase, reciboId, destaTentativa, { status: "fila" });
  } catch (erro) {
    registrarErro(`recibo ${reciboId}: ${contexto}; ficou em processando`, erro);
  }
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
// É uma compensação: nunca lança, para não esconder o erro que a motivou; se ela mesma
// falhar, registra no log (e, se as linhas não foram soltas, nem tenta apagar o recibo).
async function desfazerRecibo(supabase, reciboId, voltarPara) {
  try {
    const { error: erroLinhas } = await supabase
      .from("RecebimentoSessao")
      .update({ recibo_receita_saude: voltarPara })
      .eq("recibo_receita_saude", reciboId);
    if (erroLinhas) {
      registrarErro(`recibo ${reciboId}: compensação: não soltou as linhas; o recibo não foi apagado`, erroLinhas);
      return;
    }
    const { error: erroRecibo } = await supabase.from(TABELA).delete().eq("id", reciboId).eq("status", "fila");
    if (erroRecibo) registrarErro(`recibo ${reciboId}: compensação: não apagou o recibo`, erroRecibo);
  } catch (erro) {
    registrarErro(`recibo ${reciboId}: compensação falhou`, erro);
  }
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
// "pulado": não era a hora ou outro processo pegou; "erro": recusa definitiva (da Rebots, ou do
// próprio envio quando o pagamento mudou depois de o recibo ser criado: R26); "adiado": falha
// passageira, o recibo volta para a fila e a varredura repete.
// Não confere `emissao_automatica`: quem chama decide se envia (o botão Emitir envia mesmo
// com a chave desligada).
export async function enviarRecibo(supabase, cliente, reciboId) {
  // Erro de banco: o que foi feito até aqui continua repetível, então "adiado" (a
  // varredura tenta de novo) e o motivo vai para o log.
  const adiar = (contexto, erro) => {
    registrarErro(`recibo ${reciboId}: envio: ${contexto}`, erro);
    return "adiado";
  };

  let recibo;
  try {
    recibo = await lerRecibo(supabase, reciboId);
  } catch (erro) {
    return adiar("leitura do recibo", erro);
  }
  if (!recibo || recibo.status !== "fila") return "pulado";

  // O recebimento foi excluído (on delete set null): o recibo nunca deve ser enviado.
  if (recibo.recebimento == null) {
    try {
      const marcou = await atualizarSe(
        supabase,
        reciboId,
        { status: "fila" },
        { status: "erro", erro_codigo: null, erro_mensagem: "O recebimento deste recibo foi excluído.", erro_reenviavel: false },
      );
      return marcou ? "erro" : "pulado";
    } catch (erro) {
      return adiar("gravação do erro de recebimento excluído", erro);
    }
  }

  let emissor;
  try {
    emissor = await lerEmissor(supabase, recibo.owner);
  } catch (erro) {
    return adiar("leitura do emissor", erro);
  }
  const pronto =
    emissor?.modo === "rebots" &&
    emissor.issuer_code &&
    emissor.emissor_ativo_em &&
    emissor.emissor_ambiente === recibo.ambiente &&
    !emissor.bloqueio_codigo;
  if (!pronto) return "pulado";

  const tentativa = Number(recibo.tentativas_envio ?? 0);
  let reivindicou;
  try {
    reivindicou = await atualizarSe(
      supabase,
      reciboId,
      { status: "fila", tentativas_envio: tentativa },
      { status: "processando", tentativas_envio: tentativa + 1 },
    );
  } catch (erro) {
    // Não se desfaz às cegas: se a reivindicação chegou a valer e outro processo já a
    // refez, devolver à fila abriria a porta para um envio em dobro.
    return adiar("reivindicação do recibo", erro);
  }
  if (!reivindicou) return "pulado";

  // R26: já reivindicado (os gatilhos do banco travam o pagamento a partir daqui) e antes de chamar
  // a Rebots, confere se o pagamento ainda é o do snapshot. Mudou: erro definitivo (libera o lugar
  // do índice único; o profissional usa "Emitir de novo", que relê os dados atuais). Falha do banco
  // na conferência não diz nada sobre o pagamento: volta para a fila, repetível.
  const destaTentativa = { status: "processando", tentativas_envio: tentativa + 1 };
  let confere;
  try {
    confere = await pagamentoConfereComRecibo(supabase, recibo);
  } catch (erro) {
    registrarErro(`recibo ${reciboId}: envio: conferência do pagamento`, erro);
    await devolverParaFila(supabase, reciboId, destaTentativa, "voltar para a fila falhou");
    return "adiado";
  }
  if (!confere) {
    try {
      const marcou = await atualizarSe(supabase, reciboId, destaTentativa, {
        status: "erro",
        erro_codigo: null,
        erro_mensagem: MOTIVO_PAGAMENTO_MUDOU,
        erro_reenviavel: false,
      });
      return marcou ? "erro" : "pulado";
    } catch (erro) {
      registrarErro(`recibo ${reciboId}: envio: gravação do erro de pagamento mudado`, erro);
      await devolverParaFila(supabase, reciboId, destaTentativa, "voltar para a fila falhou");
      return "adiado";
    }
  }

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
  if (resultado.tipo === "temporario" || resultado.tipo === "auth") {
    await devolverParaFila(supabase, reciboId, destaTentativa, "voltar para a fila falhou");
    return "adiado";
  }
  try {
    await atualizarSe(supabase, reciboId, destaTentativa, {
      status: "erro",
      erro_codigo: resultado.codigo ?? null,
      erro_mensagem: resultado.mensagem,
      erro_reenviavel: false,
    });
    return "erro";
  } catch (erro) {
    // A recusa não pôde ser gravada: não declara "erro" definitivo por causa do banco. Volta
    // para a fila, e a próxima tentativa recebe a mesma recusa e a grava.
    registrarErro(`recibo ${reciboId}: envio: gravação da recusa da Rebots`, erro);
    await devolverParaFila(supabase, reciboId, destaTentativa, "voltar para a fila falhou");
    return "adiado";
  }
}

// Pede à Rebots o cancelamento de um recibo emitido. Em caso de sucesso o recibo fica
// `cancelando` até o callback; qualquer falha o devolve a `emitido` com `ultimo_erro`.
// Devolve { ok: true } | { ok: false, mensagem } (recusa da própria PsiAgente: texto próprio,
// em português) | { ok: false, mensagem, falha } (recusa da Rebots: `falha` é a resposta dela).
export async function cancelarRecibo(supabase, cliente, reciboId, motivo) {
  // Erro de banco antes de qualquer mudança: nada foi alterado, é só repetir.
  const indisponivel = (contexto, erro) => {
    registrarErro(`recibo ${reciboId}: cancelamento: ${contexto}`, erro);
    return { ok: false, mensagem: TENTAR_DE_NOVO };
  };

  let recibo;
  try {
    recibo = await lerRecibo(supabase, reciboId);
  } catch (erro) {
    return indisponivel("leitura do recibo", erro);
  }
  if (!recibo) return { ok: false, mensagem: "Recibo não encontrado." };
  if (recibo.status !== "emitido") return { ok: false, mensagem: "Só é possível cancelar um recibo emitido." };

  let emissor;
  try {
    emissor = await lerEmissor(supabase, recibo.owner);
  } catch (erro) {
    return indisponivel("leitura do emissor", erro);
  }
  if (!emissor?.issuer_code || emissor.emissor_ambiente !== recibo.ambiente) {
    return { ok: false, mensagem: "O emissor deste recibo não está ativo no ambiente em que ele foi emitido." };
  }

  const tentativa = Number(recibo.tentativas_cancelamento ?? 0);
  let reivindicou;
  try {
    reivindicou = await atualizarSe(
      supabase,
      reciboId,
      { status: "emitido", tentativas_cancelamento: tentativa },
      { status: "cancelando", tentativas_cancelamento: tentativa + 1, motivo_cancelamento: motivo },
    );
  } catch (erro) {
    return indisponivel("reivindicação do recibo", erro);
  }
  if (!reivindicou) return { ok: false, mensagem: "Este recibo já está sendo cancelado ou mudou de estado." };

  const resultado = await chamarRebots(() =>
    cliente.cancelar({ issuerCode: emissor.issuer_code, receiptId: recibo.id, reason: motivo }),
  );
  if (resultado.ok) return { ok: true };

  try {
    await atualizarSe(
      supabase,
      reciboId,
      { status: "cancelando", tentativas_cancelamento: tentativa + 1 },
      { status: "emitido", ultimo_erro: resultado.mensagem, motivo_cancelamento: null },
    );
  } catch (erro) {
    // O erro da Rebots é o que importa para quem pediu; o recibo ficou em `cancelando`.
    registrarErro(`recibo ${reciboId}: cancelamento: voltar para emitido falhou; ficou em cancelando`, erro);
  }
  // `falha` é a resposta da Rebots: quem pediu escolhe o texto do navegador pelo tipo dela
  // (mensagem-falha.js). `mensagem` é o texto da Rebots, que já foi para `ultimo_erro` acima.
  return { ok: false, mensagem: resultado.mensagem, falha: resultado };
}

// Recusa de reenviar / emitir de novo um recibo cuja linha já está no arquivo do Carnê-Leão.
// `acao`: "reenviar" | "emitir".
const motivoJaNoArquivo = (acao) =>
  `Este pagamento já foi incluído no arquivo do Carnê-Leão; ${acao === "emitir" ? "emitir o recibo de novo" : "reenviar o recibo"} o declararia duas vezes. Se o arquivo ainda não foi entregue à Receita, desmarque o pagamento na tela do Carnê-Leão (botão "Desmarcar") e ${acao === "emitir" ? "emita o recibo de novo" : "reenvie o recibo"}.`;

// Alguma linha de pagamento do recibo já entrou num arquivo do Carnê-Leão? Lança ErroDeBanco se
// o banco falhar.
async function haLinhaNoArquivo(supabase, reciboId) {
  const { data, error } = await supabase
    .from("RecebimentoSessao")
    .select("id")
    .eq("recibo_receita_saude", reciboId)
    .not("carne_leao_gerado_em", "is", null)
    .limit(1);
  if (error) throw new ErroDeBanco("conferir as linhas do recibo", "RecebimentoSessao", error);
  return (data?.length ?? 0) > 0;
}

// Erro corrigível (com erro_reenviavel) volta para a fila com o mesmo receipt_id. Devolve
// { ok: true } se voltou ou { ok: false, motivo } (texto em português para o profissional) se o
// recibo mudou de estado ou foi recusado; lança ErroDeBanco se o banco falhar (não é "mudou de
// estado").
// `alertada_em` é zerado na MESMA gravação: numa segunda escrita, uma falha dela deixaria o
// recibo na fila com o alerta antigo, e um novo erro dele nunca mais seria avisado.
// Recusa (recibo intacto) se uma linha dele já está marcada como incluída no arquivo do
// Carnê-Leão: o recibo em erro nunca chegou à emissão final (só ela marca as linhas, no callback),
// então a marca veio da exportação manual e reenviar declararia o mesmo pagamento duas vezes. A
// conferência e a gravação são duas consultas: exportar o arquivo no intervalo entre elas (um
// clique humano, milissegundos) ainda passaria; fechar isso pede uma função no banco.
export async function reenviarCorrigido(supabase, reciboId) {
  const mudou = { ok: false, motivo: "Este recibo mudou de estado (talvez já tenha sido reenviado). Atualize a página." };

  if (await haLinhaNoArquivo(supabase, reciboId)) {
    // Se o recibo já deixou de ser reenviável (o callback o emitiu e marcou as linhas), o que
    // aconteceu foi a mudança de estado, não o arquivo.
    const atual = await lerRecibo(supabase, reciboId);
    if (atual?.status !== "erro" || atual.erro_reenviavel !== true) return mudou;
    return { ok: false, motivo: motivoJaNoArquivo("reenviar") };
  }

  const voltou = await atualizarSe(
    supabase,
    reciboId,
    { status: "erro", erro_reenviavel: true },
    { status: "fila", erro_codigo: null, erro_mensagem: null, erro_reenviavel: false, alertada_em: null },
  );
  return voltou ? { ok: true } : mudou;
}

// "Emitir de novo": de um recibo em erro definitivo ou cancelado cria OUTRO recibo (id
// novo). Relê as linhas ATUAIS do recibo antigo e revalida, para valer o CPF que o
// profissional corrigiu no cadastro (o snapshot antigo reenviaria o mesmo erro). Do erro
// definitivo, recusa se alguma linha já foi para o arquivo do Carnê-Leão (R24, ver abaixo).
// Clique duplo: o segundo insert bate no índice único e devolve { novoId: null }.
export async function emitirDeNovo(supabase, reciboId, { listarLinhas, hoje, emissor, ambiente }) {
  const recusa = (motivo) => ({ novoId: null, motivo });

  let antigo;
  try {
    antigo = await lerRecibo(supabase, reciboId);
  } catch (erro) {
    registrarErro(`recibo ${reciboId}: emitir de novo: leitura do recibo`, erro);
    return recusa(TENTAR_DE_NOVO);
  }
  if (!antigo) return recusa("Recibo não encontrado.");
  const refazivel = antigo.status === "cancelado" || (antigo.status === "erro" && !antigo.erro_reenviavel);
  if (!refazivel) return recusa("Só é possível emitir de novo um recibo cancelado ou com erro que não pode ser reenviado.");
  if (emissor?.owner !== antigo.owner) return recusa("O emissor informado não é o dono deste recibo.");
  if (antigo.recebimento == null) return recusa("O recebimento deste recibo foi excluído.");
  if (!cpfComDigitosValidos(emissor.cpf_emissor)) return recusa(MOTIVO_CPF_EMISSOR);

  // R24: o recibo em erro definitivo não segura a linha (só o callback de uma emissão com sucesso
  // marca `carne_leao_gerado_em`), então a marca de uma linha dele veio da exportação manual do
  // Carnê-Leão: emitir de novo declararia o pagamento duas vezes (arquivo e Rebots). No cancelado a
  // marca é da própria emissão (callback), e é por isso que `jaGerado` é descartado mais abaixo.
  if (antigo.status === "erro") {
    try {
      if (await haLinhaNoArquivo(supabase, antigo.id)) return recusa(motivoJaNoArquivo("emitir"));
    } catch (erro) {
      registrarErro(`recibo ${reciboId}: emitir de novo: conferência das linhas no arquivo`, erro);
      return recusa(TENTAR_DE_NOVO);
    }
  }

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
