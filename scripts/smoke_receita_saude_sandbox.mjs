// Smoke do Receita Saúde (Rebots) contra o SANDBOX REAL e o app PUBLICADO. Só dados fictícios.
//
//   node scripts/smoke_receita_saude_sandbox.mjs
//
// Roda DEPOIS do deploy e do registro do callback do sandbox
// (node scripts/receita-saude-registrar-callback.mjs sandbox): a Rebots só dispara o callback
// para um endereço https público.
//
// O que faz (nesta ordem):
//   1. confere que a rota do callback está no ar e recusa chamada sem token (401);
//   2. executa, só para leitura, o select compartilhado de web/lib/data/carne-leao.js
//      (com o embed Recibo:ReciboReceitaSaude!recibo_receita_saude) no PostgREST real;
//   3. cria no banco um usuário, um paciente e um emissor de teste e ativa o emissor no sandbox;
//   4. cria um recibo de teste no banco, emite pela Rebots e espera o callback chegar ao app
//      (poll no banco por status = 'emitido', até 60 s);
//   5. confere o lançamento de consumo "sandbox", cancela, espera 'cancelado' e confere o
//      lançamento do cancelamento;
//   6. confere que o consumo de PRODUÇÃO continua zerado e que nada foi entregue a ninguém;
//   7. termina com o reset do sandbox (DELETE /sandbox/reset) e remove do banco SÓ as linhas que
//      ele mesmo criou (por id exato).
//
// ATENÇÃO: o reset apaga TODOS os dados do cliente de teste na Rebots (emissores e recibos de
// sandbox), inclusive os criados pela interface. Rode o smoke ANTES do ensaio pela interface;
// se rodar depois, ative o emissor de novo na tela.
//
// Variáveis de ambiente (nenhum valor é impresso):
//   REBOTS_API_URL                     tem de ser a API do SANDBOX (senão o script recusa)
//   REBOTS_IDENTIFICADOR, REBOTS_MASTER_KEY
//   APP_BASE_URL                       endereço https público do app publicado
//   NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   o MESMO banco que o app publicado usa
//
// Termina com a linha "SMOKE OK" se todas as verificações obrigatórias passaram; do contrário
// imprime "SMOKE FALHOU" e sai com código diferente de zero. As linhas "CONFERIR" registram fatos
// que a etapa 1 precisa confirmar contra os serviços reais. Nunca imprime chave, token, CPF nem o
// conteúdo do PDF.

import crypto from "node:crypto";
import fs from "node:fs";
import { cancelarRecibo } from "../web/lib/receita-saude/emissao.js";
import { gerarIssuerCode } from "../web/lib/receita-saude/emissor.js";
import { normalizarRegistroCrp } from "../web/lib/receita-saude/validacao.js";
import { consumoDosMeses, mesBrasilia, resumirConsumo } from "../web/lib/receita-saude/consumo.js";
import { OCUPACAO_PSICOLOGO, TERMO_VERSAO } from "../web/lib/receita-saude/constantes.js";
import { hojeISO } from "../web/lib/periodo-agenda.js";
import {
  VARIAVEIS_SUPABASE,
  ambienteDaApiConfigurada,
  criarClienteDaRebots,
  criarSupabaseDeServico,
  descreverFalha,
  executar,
  exigirVariaveis,
  limpar,
  recusar,
  segredosDoAmbiente,
  urlDoCallback,
  urlPublicaDoApp,
} from "./receita-saude-comum.mjs";

// Dados FICTÍCIOS (CPFs de exemplo com dígito verificador válido; registro inventado).
const CPF_EMISSOR = "11144477735";
const CPF_PAGADOR = "52998224725";
const REGISTRO = "06/54321";
const VALOR = 150;
const DESCRICAO = "Atendimento psicologico";
const MOTIVO_CANCELAMENTO = "Cancelamento do smoke de teste";
const LIMITE_CALLBACK_MS = 60_000;

const RECIBOS = "ReciboReceitaSaude";
const PROCESSAMENTOS = "ReceitaSaudeProcessamento";
const EMISSORES = "ReceitaSaudeEmissor";

const espera = (ms) => new Promise((resolver) => setTimeout(resolver, ms));

// ---------------------------------------------------------------- relatório

const resultados = [];
function verificar(nome, passou, detalhe = "") {
  resultados.push({ nome, passou: Boolean(passou) });
  console.log(`${passou ? "PASS" : "FAIL"}  ${nome}${detalhe ? `  [${detalhe}]` : ""}`);
  return Boolean(passou);
}
const conferir = (rotulo, texto) => console.log(`CONFERIR ${rotulo}: ${texto}`);

// ---------------------------------------------------------------- banco

// Resultado do Supabase -> dados, ou erro com texto limpo (a mensagem do banco pode trazer valores).
function dadosOuErro(resposta, contexto) {
  if (resposta.error) throw new Error(`${contexto}: ${limpar(resposta.error.message)} (código ${resposta.error.code ?? "?"})`);
  return resposta.data;
}

// Espera o recibo chegar em `alvo`. `parar(linha)` encerra antes do prazo com falha.
async function esperarStatus(supabase, reciboId, alvo, parar) {
  const fim = Date.now() + LIMITE_CALLBACK_MS;
  for (;;) {
    const linha = dadosOuErro(
      await supabase.from(RECIBOS).select("status, erro_codigo, erro_mensagem, ultimo_erro").eq("id", reciboId).maybeSingle(),
      "leitura do recibo de teste",
    );
    if (linha?.status === alvo) return { ok: true, linha };
    if (linha && parar(linha)) return { ok: false, linha };
    if (Date.now() >= fim) return { ok: false, linha, esgotou: true };
    await espera(1000);
  }
}

async function lerLancamentos(supabase, reciboId) {
  return dadosOuErro(
    await supabase.from(PROCESSAMENTOS).select("id, acao, tentativa, sucesso, ambiente, ocorrido_em").eq("recibo", reciboId).order("id"),
    "leitura dos lançamentos de consumo",
  );
}

// ---------------------------------------------------------------- limpeza

// Remove SÓ o que este script criou, por id exato (ids guardados em `estado` na hora do insert),
// e depois confere por nova leitura que nada ficou para trás.
async function limparBanco(supabase, estado) {
  const removidos = { lancamentos: 0, recibo: 0, paciente: 0, emissor: 0, usuario: 0 };
  const erros = [];
  const tentar = async (rotulo, acao) => {
    try {
      await acao();
    } catch (erro) {
      erros.push(`${rotulo}: ${limpar(erro?.message ?? erro)}`);
    }
  };

  if (estado.reciboId) {
    await tentar("lançamentos", async () => {
      const ids = (await lerLancamentos(supabase, estado.reciboId)).map((l) => l.id);
      if (ids.length === 0) return;
      removidos.lancamentos = dadosOuErro(await supabase.from(PROCESSAMENTOS).delete().in("id", ids).select("id"), "exclusão dos lançamentos").length;
    });
    await tentar("recibo", async () => {
      removidos.recibo = dadosOuErro(await supabase.from(RECIBOS).delete().eq("id", estado.reciboId).select("id"), "exclusão do recibo").length;
    });
  }
  if (estado.pacienteId) {
    await tentar("paciente", async () => {
      removidos.paciente = dadosOuErro(await supabase.from("Paciente").delete().eq("id", estado.pacienteId).select("id"), "exclusão do paciente").length;
    });
  }
  if (estado.userId) {
    await tentar("emissor", async () => {
      removidos.emissor = dadosOuErro(await supabase.from(EMISSORES).delete().eq("owner", estado.userId).select("owner"), "exclusão do emissor").length;
    });
    await tentar("usuário", async () => {
      const { error } = await supabase.auth.admin.deleteUser(estado.userId);
      if (error) throw new Error(`exclusão do usuário: ${limpar(error.message)}`);
      removidos.usuario = 1;
    });
  }

  // Confere: nada do que foi criado pode continuar no banco.
  const restantes = [];
  const sobrou = async (rotulo, leitura) => {
    await tentar(`conferência de ${rotulo}`, async () => {
      const dados = dadosOuErro(await leitura, `conferência de ${rotulo}`);
      if (Array.isArray(dados) ? dados.length > 0 : Boolean(dados?.user)) restantes.push(rotulo);
    });
  };
  if (estado.reciboId) {
    await sobrou("lançamentos", supabase.from(PROCESSAMENTOS).select("id").eq("recibo", estado.reciboId));
    await sobrou("recibo", supabase.from(RECIBOS).select("id").eq("id", estado.reciboId));
  }
  if (estado.pacienteId) await sobrou("paciente", supabase.from("Paciente").select("id").eq("id", estado.pacienteId));
  if (estado.userId) {
    await sobrou("emissor", supabase.from(EMISSORES).select("owner").eq("owner", estado.userId));
    await tentar("conferência do usuário", async () => {
      const { data } = await supabase.auth.admin.getUserById(estado.userId);
      if (data?.user) restantes.push("usuário de teste");
    });
  }

  const total = Object.values(removidos).reduce((soma, n) => soma + n, 0);
  console.log(
    `Limpeza do banco: ${total} linha(s) removida(s) (lançamentos ${removidos.lancamentos}, recibo ${removidos.recibo}, ` +
      `paciente ${removidos.paciente}, emissor ${removidos.emissor}, usuário de teste ${removidos.usuario}).`,
  );
  const limpo = erros.length === 0 && restantes.length === 0;
  verificar(
    "limpeza: as linhas de teste do banco foram removidas",
    limpo,
    limpo ? "" : [...erros, restantes.length ? `ainda existem: ${restantes.join(", ")}` : ""].filter(Boolean).join("; "),
  );
  if (!limpo) {
    console.error(
      `Conferir à mão no banco (tudo criado por este smoke): usuário de teste ${estado.userId ?? "-"}, ` +
        `recibo ${estado.reciboId ?? "-"}, paciente ${estado.pacienteId ?? "-"}.`,
    );
  }
}

// ---------------------------------------------------------------- roteiro

async function roteiro({ supabase, cliente, estado, segredos, appUrl }) {
  const rodar = async (nome, passo) => {
    try {
      return await passo();
    } catch (erro) {
      verificar(nome, false, limpar(erro?.message ?? erro, segredos));
      return undefined;
    }
  };

  // 1. A rota do callback está no ar e recusa quem não tem o token.
  await rodar("rota do callback no ar e recusando chamada sem token", async () => {
    const resposta = await fetch(urlDoCallback(appUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(20_000),
    });
    verificar("rota do callback no ar e recusando chamada sem token", resposta.status === 401, `HTTP ${resposta.status}`);
  });

  // 2. O select compartilhado do Carnê-Leão no PostgREST real (só leitura).
  await rodar("select compartilhado do Carnê-Leão aceito pelo PostgREST (embed Recibo)", async () => {
    const fonte = fs.readFileSync(new URL("../web/lib/data/carne-leao.js", import.meta.url), "utf8");
    const achado = /const SELECT_RECEBIMENTO_SESSAO =\s*"([^"]+)"/.exec(fonte);
    if (!achado) throw new Error("não achei SELECT_RECEBIMENTO_SESSAO em web/lib/data/carne-leao.js");
    const { data, error } = await supabase.from("RecebimentoSessao").select(achado[1]).limit(1);
    const linhas = data?.length ?? 0;
    const comEmbed = linhas === 0 ? "sem linha para conferir o formato" : "Recibo" in data[0] ? "campo Recibo presente" : "campo Recibo AUSENTE";
    const passou = !error && (linhas === 0 || "Recibo" in data[0]);
    verificar(
      "select compartilhado do Carnê-Leão aceito pelo PostgREST (embed Recibo)",
      passou,
      error ? `código ${error.code ?? "?"}: ${limpar(error.message, segredos)}` : `${linhas} linha(s) lida(s); ${comEmbed}`,
    );
    conferir(
      "(c)",
      passou
        ? "o embed Recibo:ReciboReceitaSaude!recibo_receita_saude(status, ambiente) funciona no PostgREST real."
        : "o embed do select compartilhado FALHOU: /carne-leao, o arquivo manual e o envio automático dependem dele.",
    );
  });

  // 3. Usuário, paciente e emissor de teste (tudo fictício) e ativação no sandbox.
  const sufixo = crypto.randomBytes(4).toString("hex");
  const registro = normalizarRegistroCrp(REGISTRO);
  if (!registro) throw new Error("registro fictício rejeitado pelo normalizador de CRP");

  const preparado = await rodar("preparação: usuário e paciente de teste", async () => {
    const criado = dadosOuErro(
      await supabase.auth.admin.createUser({
        email: `smoke-receita-saude-${sufixo}@example.com`,
        password: crypto.randomBytes(18).toString("base64url"),
        email_confirm: true,
      }),
      "criação do usuário de teste",
    );
    estado.userId = criado.user.id;
    estado.issuerCode = gerarIssuerCode(estado.userId, 1);

    const paciente = dadosOuErro(
      await supabase.from("Paciente").insert({ owner: estado.userId, nome: `Paciente Smoke Receita Saude ${sufixo}`, documento: "recibo" }).select("id").single(),
      "criação do paciente de teste",
    );
    estado.pacienteId = paciente.id;
    verificar("preparação: usuário e paciente de teste", true, "dados fictícios criados");
    return true;
  });
  if (!preparado) return;

  const ativacao = await cliente.ativarEmissor({
    issuerCode: estado.issuerCode,
    cpf: CPF_EMISSOR,
    occupationCode: OCUPACAO_PSICOLOGO,
    registration: registro,
  });
  if (!verificar("emissor de teste ativado no sandbox", ativacao.ok, ativacao.ok ? "" : descreverFalha(ativacao, segredos))) return;

  const segunda = await cliente.ativarEmissor({
    issuerCode: estado.issuerCode,
    cpf: CPF_EMISSOR,
    occupationCode: OCUPACAO_PSICOLOGO,
    registration: registro,
  });
  conferir(
    "(b)",
    segunda.ok
      ? "ativar de novo um issuer_code que já existe é idempotente: a Rebots respondeu ok."
      : `ativar de novo um issuer_code que já existe NÃO é idempotente: ${descreverFalha(segunda, segredos)}.`,
  );

  const agoraIso = new Date().toISOString();
  const emissorGravado = await rodar("emissor de teste gravado no banco (modo rebots, ativo no sandbox)", async () => {
    dadosOuErro(
      await supabase.from(EMISSORES).insert({
        owner: estado.userId,
        modo: "rebots",
        emissao_automatica: true,
        liberado: true,
        issuer_code: estado.issuerCode,
        issuer_versao: 1,
        emissor_ambiente: "sandbox",
        cpf_emissor: CPF_EMISSOR,
        registro_emissor: registro,
        occupation_code: OCUPACAO_PSICOLOGO,
        aceite_em: agoraIso,
        aceite_versao: TERMO_VERSAO,
        procuracao_declarada_em: agoraIso,
        duas_etapas_conferida_em: agoraIso,
        emissor_ativo_em: agoraIso,
        ativado_em: agoraIso,
      }),
      "criação do emissor de teste",
    );
    verificar("emissor de teste gravado no banco (modo rebots, ativo no sandbox)", true);
    return true;
  });
  if (!emissorGravado) return;

  // 4. Recibo de teste: nasce 'processando' (como o app o deixa ao reivindicar o envio), com o
  //    contato do pagador VAZIO (nenhuma entrega possível) e sem recebimento real.
  const hoje = hojeISO();
  const criadoRecibo = await rodar("recibo de teste criado no banco", async () => {
    const recibo = dadosOuErro(
      await supabase
        .from(RECIBOS)
        .insert({
          owner: estado.userId,
          recebimento: null,
          paciente: estado.pacienteId,
          cpf_pagador: CPF_PAGADOR,
          cpf_beneficiario: CPF_PAGADOR,
          pagador_nome: "Pagador Ficticio",
          valor: VALOR,
          data_pagamento: hoje,
          descricao: DESCRICAO,
          ambiente: "sandbox",
          status: "processando",
          tentativas_envio: 1,
        })
        .select("id")
        .single(),
      "criação do recibo de teste",
    );
    estado.reciboId = recibo.id;
    verificar("recibo de teste criado no banco", true, `recibo #${estado.reciboId}`);
    return true;
  });
  if (!criadoRecibo) return;

  const emissao = await cliente.emitir({
    issuerCode: estado.issuerCode,
    receiptId: estado.reciboId,
    payer: CPF_PAGADOR,
    beneficiary: CPF_PAGADOR,
    amount: VALOR,
    date: hoje,
    description: DESCRICAO,
  });
  if (!verificar("emissão aceita pela Rebots (sandbox)", emissao.ok, emissao.ok ? "" : descreverFalha(emissao, segredos))) return;

  // 5. O callback chega ao app e o recibo vira 'emitido'.
  const emitido = await rodar("callback de emissão chegou ao app e o recibo ficou 'emitido'", async () => {
    const emissaoEsperada = await esperarStatus(supabase, estado.reciboId, "emitido", (linha) => linha.status === "erro");
    const detalhe = emissaoEsperada.ok
      ? ""
      : emissaoEsperada.esgotou
        ? `sem callback em ${LIMITE_CALLBACK_MS / 1000} s (status ${emissaoEsperada.linha?.status ?? "?"})`
        : `recibo em erro (código ${emissaoEsperada.linha?.erro_codigo ?? "?"}): ${limpar(emissaoEsperada.linha?.erro_mensagem ?? "", segredos)}`;
    verificar("callback de emissão chegou ao app e o recibo ficou 'emitido'", emissaoEsperada.ok, detalhe);
    conferir(
      "(a)",
      emissaoEsperada.ok
        ? "o callback chegou ao app, então o registro do endpoint (POST /endpoint com {identificador, url, token}) foi aceito."
        : "o callback NÃO chegou: confira o registro do endpoint (corpo {identificador, url, token}) e o token do sandbox no app.",
    );
    return emissaoEsperada.ok;
  });
  if (!emitido) return;

  await rodar("recibo emitido com chave e PDF guardado", async () => {
    const linha = dadosOuErro(
      await supabase.from(RECIBOS).select("chave, pdf_base64, emitido_em").eq("id", estado.reciboId).single(),
      "leitura do recibo emitido",
    );
    const pdf = typeof linha.pdf_base64 === "string" && linha.pdf_base64.startsWith("JVBER"); // "%PDF" em base64
    verificar("recibo emitido com chave e PDF guardado", Boolean(linha.chave) && pdf && Boolean(linha.emitido_em), `PDF ${pdf ? "válido" : "ausente ou inválido"}`);
    console.log(`INFO  a chave do recibo de sandbox ${String(linha.chave).startsWith("SANDBOX") ? "tem" : "NÃO tem"} o prefixo SANDBOX`);
  });

  await rodar("lançamento de consumo da emissão (sandbox, sucesso)", async () => {
    const lancamentos = await lerLancamentos(supabase, estado.reciboId);
    const emissaoLancada = lancamentos.filter((l) => l.acao === "issue");
    verificar(
      "lançamento de consumo da emissão (sandbox, sucesso)",
      emissaoLancada.length === 1 && emissaoLancada[0].ambiente === "sandbox" && emissaoLancada[0].sucesso === true && emissaoLancada[0].tentativa === 1,
      `${emissaoLancada.length} lançamento(s) de emissão`,
    );
  });

  // 6. Cancelamento (pelo mesmo caminho do app) e o callback dele.
  const cancelamento = await rodar("cancelamento aceito pela Rebots (sandbox)", async () => {
    const r = await cancelarRecibo(supabase, cliente, estado.reciboId, MOTIVO_CANCELAMENTO);
    verificar("cancelamento aceito pela Rebots (sandbox)", r.ok, r.ok ? "" : limpar(r.mensagem, segredos));
    return r.ok;
  });
  if (cancelamento) {
    await rodar("callback de cancelamento chegou ao app e o recibo ficou 'cancelado'", async () => {
      const cancelamentoEsperado = await esperarStatus(supabase, estado.reciboId, "cancelado", (linha) => linha.status === "emitido" && Boolean(linha.ultimo_erro));
      const detalhe = cancelamentoEsperado.ok
        ? ""
        : cancelamentoEsperado.esgotou
          ? `sem callback em ${LIMITE_CALLBACK_MS / 1000} s (status ${cancelamentoEsperado.linha?.status ?? "?"})`
          : `cancelamento falhou: ${limpar(cancelamentoEsperado.linha?.ultimo_erro ?? "", segredos)}`;
      verificar("callback de cancelamento chegou ao app e o recibo ficou 'cancelado'", cancelamentoEsperado.ok, detalhe);
    });
  }

  // 7. Consumo: sandbox lançado, produção zerada; nada entregue.
  await rodar("lançamentos de consumo do ciclo completo (sandbox) e produção zerada", async () => {
    const lancamentos = await lerLancamentos(supabase, estado.reciboId);
    const cancelamentoLancado = lancamentos.filter((l) => l.acao === "cancel");
    verificar(
      "lançamento de consumo do cancelamento (sandbox, sucesso)",
      cancelamentoLancado.length === 1 && cancelamentoLancado[0].ambiente === "sandbox" && cancelamentoLancado[0].sucesso === true,
      `${cancelamentoLancado.length} lançamento(s) de cancelamento`,
    );

    const mesAtual = mesBrasilia(new Date().toISOString());
    const resumo = resumirConsumo(lancamentos, mesAtual);
    const meses = consumoDosMeses(lancamentos, mesAtual);
    const zerado = resumo.processamentos === 0 && resumo.valorCentavos === 0 && resumo.falhas === 0;
    verificar(
      "consumo de produção do mês continua zerado com os lançamentos de sandbox",
      zerado && meses.length === 1 && meses[0].processamentos === 0,
      `${lancamentos.length} lançamento(s) de sandbox; processamentos de produção ${resumo.processamentos}`,
    );
    conferir(
      "(d)",
      zerado
        ? "resumirConsumo e consumoDosMeses deixam o sandbox de fora dos totais de produção."
        : "resumirConsumo contou lançamento de SANDBOX nos totais de produção: bug de cobrança.",
    );
  });

  await rodar("nada de sandbox foi entregue (e-mail, WhatsApp, cópia ao profissional)", async () => {
    const linha = dadosOuErro(
      await supabase.from(RECIBOS).select("enviada_email_em, enviada_whatsapp_em, copia_profissional_em, tentativas_entrega").eq("id", estado.reciboId).single(),
      "leitura das colunas de entrega",
    );
    const nada = !linha.enviada_email_em && !linha.enviada_whatsapp_em && !linha.copia_profissional_em && Number(linha.tentativas_entrega) === 0;
    verificar("nada de sandbox foi entregue (e-mail, WhatsApp, cópia ao profissional)", nada);
  });
}

// ---------------------------------------------------------------- principal

async function principal() {
  const env = process.env;

  // Trava principal, antes de qualquer outra coisa: só roda contra o sandbox.
  const ambiente = ambienteDaApiConfigurada(env);
  if (ambiente !== "sandbox") {
    recusar("REBOTS_API_URL não é a API do sandbox. Este smoke emite e cancela recibos de teste e apaga dados: só roda contra o sandbox. Nada foi enviado.");
  }
  exigirVariaveis(env, ["REBOTS_IDENTIFICADOR", "REBOTS_MASTER_KEY", "APP_BASE_URL", ...VARIAVEIS_SUPABASE]);
  const appUrl = urlPublicaDoApp(env.APP_BASE_URL);

  const segredos = segredosDoAmbiente(env);
  const supabase = criarSupabaseDeServico(env);
  const cliente = criarClienteDaRebots(env, supabase);
  const estado = {};

  console.log("Smoke do Receita Saúde contra o sandbox da Rebots e o app publicado (dados fictícios).");
  try {
    await roteiro({ supabase, cliente, estado, segredos, appUrl });
  } catch (erro) {
    verificar("roteiro do smoke terminou sem erro inesperado", false, limpar(`${erro?.name}: ${erro?.message}`, segredos));
  } finally {
    // O reset do sandbox e a limpeza do banco rodam sempre, mesmo depois de uma falha.
    try {
      const reset = await cliente.resetarSandbox();
      verificar("reset do sandbox (DELETE /sandbox/reset)", reset.ok, reset.ok ? "" : descreverFalha(reset, segredos));
      conferir(
        "(e)",
        reset.ok
          ? "DELETE /sandbox/reset com o corpo {identificador} foi aceito pela Rebots."
          : "DELETE /sandbox/reset NÃO foi aceito como enviado (corpo {identificador}): confira o formato na documentação da Rebots.",
      );
    } catch (erro) {
      verificar("reset do sandbox (DELETE /sandbox/reset)", false, limpar(erro?.message ?? erro, segredos));
    }
    try {
      await limparBanco(supabase, estado);
    } catch (erro) {
      verificar("limpeza: as linhas de teste do banco foram removidas", false, limpar(erro?.message ?? erro, segredos));
    }
  }

  const falhas = resultados.filter((r) => !r.passou).length;
  console.log(falhas === 0 ? "\nSMOKE OK" : `\nSMOKE FALHOU (${falhas} FAIL)`);
  if (falhas > 0) process.exitCode = 1;
}

await executar(principal);
