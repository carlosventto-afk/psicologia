import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatarListaDatas,
  montarDescricaoNota,
  formatarListaDatasCompacta,
  formatarCpf,
  montarDescricaoNotaComPaciente,
  descricaoDaNota,
  competenciaDaNota,
  escolherTomador,
  validarPreCondicoes,
  canaisDeEntrega,
  montarMensagemWhatsappNota,
  normalizarTelefoneWhatsapp,
  escaparHtml,
  MOTIVOS,
  somarValores,
  notasAtivas,
  contarRejeitadas,
  planejarNotas,
  montarPayloadEmissao,
  montarAtualizacaoResultado,
  montarAtualizacaoFalha,
  classificarResultadoEmissao,
  montarAtualizacaoIncerta,
  validarCompetencias,
  responsavelParaTomador,
  itensSemNotaAtiva,
  tentativasDoItem,
  MENSAGEM_INCERTA,
  MOTIVO_COMPETENCIA_FUTURA,
  MOTIVO_COMPETENCIA_FUTURA_PAGAMENTO,
  origemDaCompetencia,
  validarOrigemCompetencia,
  competenciaPeloPagamento,
  notaVerificavelNaSefin,
  decidirVerificacaoSefin,
  montarAtualizacaoVerificadaAutorizada,
  montarAtualizacaoVerificadaNaoEmitida,
  MENSAGEM_VERIFICADA_NAO_EMITIDA,
} from "./nota-fiscal.js";

test("somarValores: centavos sem erro de ponto flutuante", () => {
  assert.equal(somarValores([0.1, 0.2]), 0.3);
  assert.equal(somarValores(["150.10", 150.2, 99.7]), 400);
  assert.equal(somarValores([]), 0);
});

test("notasAtivas e contarRejeitadas", () => {
  const notas = [{ status: "rejeitada" }, { status: "cancelada" }, { status: "autorizada" }, { status: "pendente" }];
  assert.equal(notasAtivas(notas).length, 2);
  assert.equal(contarRejeitadas(notas), 1);
});

test("planejarNotas: modo cobrança gera uma nota somada", () => {
  const p = planejarNotas({
    emissaoPor: "cobranca",
    rateios: [
      { id: 1, valor_aplicado: 0.1, data: "2026-05-20" },
      { id: 2, valor_aplicado: 0.2, data: "2026-05-13" },
    ],
  });
  assert.equal(p.length, 1);
  assert.equal(p[0].valor, 0.3);
  assert.equal(p[0].competencia, "2026-05-20");
  assert.deepEqual(p[0].datasISO, ["2026-05-20", "2026-05-13"]);
  assert.equal(p[0].recebimentoSessao, null);
});

test("planejarNotas: modo sessão gera uma nota por rateio", () => {
  const p = planejarNotas({
    emissaoPor: "sessao",
    rateios: [
      { id: 7, valor_aplicado: "100", data: "2026-05-20" },
      { id: 8, valor_aplicado: "80.5", data: "2026-05-13" },
    ],
  });
  assert.deepEqual(
    p.map((n) => [n.recebimentoSessao, n.valor, n.competencia, n.datasISO.length]),
    [[7, 100, "2026-05-20", 1], [8, 80.5, "2026-05-13", 1]],
  );
});

test("planejarNotas: lança sem rateio, sem data ou valor inválido", () => {
  assert.throws(() => planejarNotas({ emissaoPor: "cobranca", rateios: [] }));
  assert.throws(() => planejarNotas({ emissaoPor: "cobranca", rateios: [{ id: 1, valor_aplicado: 10, data: null }] }));
  assert.throws(() => planejarNotas({ emissaoPor: "cobranca", rateios: [{ id: 1, valor_aplicado: 0, data: "2026-05-13" }] }));
});

test("montarPayloadEmissao: campos e descrição com nome/CRP aparados", () => {
  const payload = montarPayloadEmissao({
    reserva: { ambiente: "homologacao", serie: "1", numero: 5 },
    fiscal: {
      certificado_pfx_cifrado: "pfx",
      certificado_senha_cifrada: "senha",
      documento: "123",
      inscricao_municipal: "9",
      municipio_ibge: "3550308",
      optante_simples_nacional: 3,
      regime_apuracao_sn: 1,
      codigo_tributacao_nacional: "04.03.03",
      codigo_tributacao_municipal: "001",
    },
    plano: { valor: 300, datasISO: ["2026-05-13"], competencia: "2026-05-13" },
    tomador: { documento: "11122233344", nome: "Maria", email: "" },
    nomeProfissional: "  Ana  ",
    crp: " 06/1 ",
  });
  assert.equal(payload.numero, 5);
  assert.equal(payload.competencia, "2026-05-13");
  assert.equal(payload.tomador.email, null);
  assert.equal(payload.valor, 300);
  assert.equal(payload.prestador.documento, "123");
  assert.match(payload.descricao_servico, /\nAna\nCRP: 06\/1$/);
});

test("montarAtualizacaoResultado: autorizada decodifica XML e guarda PDF", () => {
  const b64 = (s) => Buffer.from(s).toString("base64");
  const u = montarAtualizacaoResultado(
    { autorizada: true, dps_id: "D1", chave_acesso: "K", xml_dps_base64: b64("<dps/>"), xml_nfse_base64: b64("<nfse/>"), pdf_base64: "PDF", erros: [] },
    2,
  );
  assert.equal(u.status, "autorizada");
  assert.equal(u.xml_dps, "<dps/>");
  assert.equal(u.xml_nfse, "<nfse/>");
  assert.equal(u.pdf_base64, "PDF");
  assert.equal(u.erros, null);
  assert.equal(u.ultimo_erro, null);
  assert.equal(u.tentativas, 2);
});

test("montarAtualizacaoResultado: rejeitada guarda ultimo_erro e tolera ausência de XML", () => {
  const u = montarAtualizacaoResultado(
    { autorizada: false, dps_id: "D1", erros: [{ codigo: "E1", titulo: "CPF inválido", explicacao: "Revise" }] },
    1,
  );
  assert.equal(u.status, "rejeitada");
  assert.equal(u.xml_dps, null);
  assert.equal(u.ultimo_erro, "CPF inválido: Revise");
  assert.equal(montarAtualizacaoResultado({ autorizada: false }, 1).ultimo_erro, "Nota rejeitada sem detalhe do erro.");
});

test("montarAtualizacaoFalha: marca rejeitada com a mensagem", () => {
  const u = montarAtualizacaoFalha("timeout", 3);
  assert.equal(u.status, "rejeitada");
  assert.equal(u.erros[0].explicacao, "timeout");
  assert.match(u.ultimo_erro, /timeout/);
  assert.equal(u.tentativas, 3);
});

test("formatarListaDatas: uma, duas e três datas", () => {
  assert.equal(formatarListaDatas(["2026-05-13"]), "13/05/2026");
  assert.equal(formatarListaDatas(["2026-05-20", "2026-05-13"]), "13/05/2026 e 20/05/2026");
  assert.equal(
    formatarListaDatas(["2026-05-27", "2026-05-13", "2026-05-20"]),
    "13/05/2026, 20/05/2026 e 27/05/2026",
  );
});

test("formatarListaDatas: ordena e remove duplicadas", () => {
  assert.equal(
    formatarListaDatas(["2026-05-20", "2026-05-13", "2026-05-20", "2026-05-13"]),
    "13/05/2026 e 20/05/2026",
  );
  assert.equal(formatarListaDatas(["2026-05-13", "2026-05-13"]), "13/05/2026");
});

test("montarDescricaoNota: uma data", () => {
  assert.equal(
    montarDescricaoNota({ datasISO: ["2026-05-13"], nomeProfissional: "Ana Silva", crp: "06/12345" }),
    "Atendimento(s) psicológico(s) em 13/05/2026.\n\nServiço prestado por:\nAna Silva\nCRP: 06/12345",
  );
});

test("montarDescricaoNota: três datas", () => {
  assert.equal(
    montarDescricaoNota({
      datasISO: ["2026-05-27", "2026-05-13", "2026-05-20"],
      nomeProfissional: "Ana Silva",
      crp: "06/12345",
    }),
    "Atendimento(s) psicológico(s) em 13/05/2026, 20/05/2026 e 27/05/2026.\n\nServiço prestado por:\nAna Silva\nCRP: 06/12345",
  );
});

test("competenciaDaNota: maior data; erro em lista vazia", () => {
  assert.equal(competenciaDaNota(["2026-05-13", "2026-06-02", "2026-05-27"]), "2026-06-02");
  assert.throws(() => competenciaDaNota([]), /vazia/i);
});

const paciente = { nome: "Paulo", cpf: "123.456.789-09", email: "p@x.com", telefone: "11999990000" };

test("escolherTomador: responsável quando existe, com documento só dígitos", () => {
  const t = escolherTomador({
    responsavel: { nome: "Maria", cpf_cnpj: "12.345.678/0001-95", email: "m@x.com", telefone: "11988887777" },
    paciente,
  });
  assert.deepEqual(t, {
    nome: "Maria",
    documento: "12345678000195",
    email: "m@x.com",
    telefone: "11988887777",
    origem: "responsavel",
  });
});

test("escolherTomador: paciente sem responsável (null ou undefined)", () => {
  const esperado = {
    nome: "Paulo",
    documento: "12345678909",
    email: "p@x.com",
    telefone: "11999990000",
    origem: "paciente",
  };
  assert.deepEqual(escolherTomador({ responsavel: null, paciente }), esperado);
  assert.deepEqual(escolherTomador({ paciente }), esperado);
});

test("escolherTomador: sem documento válido", () => {
  assert.deepEqual(escolherTomador({ responsavel: null, paciente: { ...paciente, cpf: null } }), {
    erro: "sem_documento",
    origem: "paciente",
  });
  assert.deepEqual(escolherTomador({ responsavel: { nome: "M", cpf_cnpj: "123" }, paciente }), {
    erro: "sem_documento",
    origem: "responsavel",
  });
});

const fiscal = { certificado_pfx_cifrado: "abc", certificado_validade: "2027-01-01" };
const usuario = { crp: "06/12345" };
const tomadorOk = { nome: "P", documento: "12345678909", origem: "paciente" };
const hoje = "2026-11-12";

test("validarPreCondicoes: ok", () => {
  assert.deepEqual(validarPreCondicoes({ fiscal, usuario, tomador: tomadorOk, hoje }), { ok: true });
});

test("validarPreCondicoes: cada motivo", () => {
  assert.deepEqual(validarPreCondicoes({ fiscal: null, usuario, tomador: tomadorOk, hoje }), {
    ok: false,
    motivo: "Configure seus dados fiscais em Configurações → NFS-e.",
  });
  assert.deepEqual(
    validarPreCondicoes({ fiscal: { ...fiscal, certificado_pfx_cifrado: null }, usuario, tomador: tomadorOk, hoje }),
    { ok: false, motivo: MOTIVOS.certificadoAusente },
  );
  assert.match(MOTIVOS.certificadoAusente, /certificado/i);
  assert.deepEqual(
    validarPreCondicoes({ fiscal: { ...fiscal, certificado_validade: "2026-11-11" }, usuario, tomador: tomadorOk, hoje }),
    { ok: false, motivo: MOTIVOS.certificadoVencido },
  );
  assert.match(MOTIVOS.certificadoVencido, /vencido/i);
  assert.deepEqual(validarPreCondicoes({ fiscal, usuario: { crp: "  " }, tomador: tomadorOk, hoje }), {
    ok: false,
    motivo: "Cadastre seu CRP em Meus Dados.",
  });
  assert.equal(validarPreCondicoes({ fiscal, usuario: {}, tomador: tomadorOk, hoje }).ok, false);
  assert.deepEqual(
    validarPreCondicoes({ fiscal, usuario, tomador: { erro: "sem_documento", origem: "paciente" }, hoje }),
    { ok: false, motivo: "O tomador da nota (responsável financeiro ou paciente) não tem CPF/CNPJ cadastrado." },
  );
});

test("validarPreCondicoes: certificado que vence hoje ainda vale", () => {
  const r = validarPreCondicoes({
    fiscal: { ...fiscal, certificado_validade: "2026-11-12" },
    usuario,
    tomador: tomadorOk,
    hoje,
  });
  assert.equal(r.ok, true);
});

test("canaisDeEntrega: matriz", () => {
  const tomador = { email: "a@b.com", telefone: "(11) 98888-7777" };
  const base = { ambiente: "producao", tomador, optInWhatsapp: true, jaEnviadoEmail: false, jaEnviadoWhatsapp: false };
  assert.deepEqual(canaisDeEntrega({ ...base, ambiente: "homologacao" }), { email: false, whatsapp: false });
  assert.deepEqual(canaisDeEntrega({ ...base, optInWhatsapp: false }), { email: true, whatsapp: false });
  assert.deepEqual(canaisDeEntrega(base), { email: true, whatsapp: true });
  assert.deepEqual(canaisDeEntrega({ ...base, jaEnviadoEmail: true, jaEnviadoWhatsapp: true }), {
    email: false,
    whatsapp: false,
  });
  assert.deepEqual(canaisDeEntrega({ ...base, jaEnviadoEmail: true }), { email: false, whatsapp: true });
  assert.deepEqual(canaisDeEntrega({ ...base, tomador: { email: "", telefone: "123456789" } }), {
    email: false,
    whatsapp: false,
  });
  assert.deepEqual(canaisDeEntrega({ ...base, tomador: { email: null, telefone: null } }), {
    email: false,
    whatsapp: false,
  });
});

test("classificarResultadoEmissao: autorizada e recusa definitiva", () => {
  assert.equal(classificarResultadoEmissao({ resposta: { autorizada: true, erros: [] } }), "autorizada");
  assert.equal(
    classificarResultadoEmissao({ resposta: { autorizada: false, erros: [{ codigo: "E0312", titulo: "Regra" }] } }),
    "rejeitada",
  );
});

test("classificarResultadoEmissao: falha de transporte é incerta (flag e titulo do serviço antigo)", () => {
  assert.equal(
    classificarResultadoEmissao({ resposta: { autorizada: false, falha_transporte: true, erros: [{ codigo: "E1", titulo: "x" }] } }),
    "incerta",
  );
  assert.equal(
    classificarResultadoEmissao({ resposta: { autorizada: false, erros: [{ codigo: "?", titulo: "Falha de comunicacao com a SEFIN" }] } }),
    "incerta",
  );
  assert.equal(classificarResultadoEmissao({ resposta: null }), "incerta");
});

test("classificarResultadoEmissao: recusa sem erros listados é incerta", () => {
  assert.equal(classificarResultadoEmissao({ resposta: { autorizada: false, erros: [] } }), "incerta");
  assert.equal(classificarResultadoEmissao({ resposta: { autorizada: false } }), "incerta");
  assert.equal(
    classificarResultadoEmissao({ resposta: { autorizada: false, erros: [{ codigo: "E0312", titulo: "Regra" }] } }),
    "rejeitada",
  );
});

test("classificarResultadoEmissao: só 400/401/403/404/422 são recusa; demais 4xx são incertos", () => {
  for (const status of [400, 401, 403, 404, 422]) {
    assert.equal(classificarResultadoEmissao({ erro: Object.assign(new Error("x"), { status }) }), "rejeitada");
  }
  for (const status of [408, 409, 429, 499]) {
    assert.equal(classificarResultadoEmissao({ erro: Object.assign(new Error("x"), { status }) }), "incerta");
  }
});

test("classificarResultadoEmissao: exceção 4xx rejeita, 5xx/rede é incerta, não enviada rejeita", () => {
  assert.equal(classificarResultadoEmissao({ erro: Object.assign(new Error("x"), { status: 400 }) }), "rejeitada");
  assert.equal(classificarResultadoEmissao({ erro: Object.assign(new Error("x"), { status: 422 }) }), "rejeitada");
  assert.equal(classificarResultadoEmissao({ erro: Object.assign(new Error("x"), { status: 500 }) }), "incerta");
  assert.equal(classificarResultadoEmissao({ erro: Object.assign(new Error("x"), { status: 502 }) }), "incerta");
  assert.equal(classificarResultadoEmissao({ erro: new Error("fetch failed") }), "incerta");
  assert.equal(classificarResultadoEmissao({ erro: Object.assign(new Error("cfg"), { naoEnviada: true }) }), "rejeitada");
});

test("montarAtualizacaoIncerta: mantém pendente e guarda DPS", () => {
  const u = montarAtualizacaoIncerta(
    { resposta: { dps_id: "D9", xml_dps_base64: Buffer.from("<d/>").toString("base64"), erros: [{ titulo: "Falha de comunicacao com a SEFIN", explicacao: "timeout" }] } },
    2,
  );
  assert.equal(u.status, "pendente");
  assert.equal(u.dps_id, "D9");
  assert.equal(u.xml_dps, "<d/>");
  assert.equal(u.tentativas, 2);
  assert.ok(u.ultimo_erro.startsWith(MENSAGEM_INCERTA));
  assert.ok(u.ultimo_erro.includes("timeout"));
  const e = montarAtualizacaoIncerta({ erro: new Error("boom") }, 1);
  assert.equal(e.status, "pendente");
  assert.ok(!("dps_id" in e));
  assert.ok(e.ultimo_erro.includes("boom"));
});

test("validarCompetencias: hoje e passado ok, futuro bloqueia", () => {
  const p = (c) => ({ competencia: c });
  assert.deepEqual(validarCompetencias({ planos: [p("2026-11-12")], hoje: "2026-11-12" }), { ok: true });
  assert.deepEqual(validarCompetencias({ planos: [p("2026-10-01"), p("2026-11-11")], hoje: "2026-11-12" }), { ok: true });
  assert.deepEqual(validarCompetencias({ planos: [p("2026-10-01"), p("2026-11-13")], hoje: "2026-11-12" }), {
    ok: false,
    motivo: MOTIVO_COMPETENCIA_FUTURA,
  });
});

test("origemDaCompetencia: só 'pagamento' muda o padrão (atendimentos)", () => {
  assert.equal(origemDaCompetencia({ competencia_origem: "pagamento" }), "pagamento");
  assert.equal(origemDaCompetencia({ competencia_origem: "atendimentos" }), "atendimentos");
  for (const fiscal of [null, undefined, {}, { competencia_origem: null }, { competencia_origem: "lixo" }]) {
    assert.equal(origemDaCompetencia(fiscal), "atendimentos");
  }
});

test("validarOrigemCompetencia: aceita as duas origens e recusa o resto", () => {
  assert.deepEqual(validarOrigemCompetencia("atendimentos"), { ok: true, origem: "atendimentos" });
  assert.deepEqual(validarOrigemCompetencia("pagamento"), { ok: true, origem: "pagamento" });
  for (const v of [null, undefined, "", "Pagamento", "hoje", 1]) {
    const r = validarOrigemCompetencia(v);
    assert.equal(r.ok, false);
    assert.match(r.motivo, /competência/i);
  }
});

test("competenciaPeloPagamento: normaliza para YYYY-MM-DD e recusa data inválida", () => {
  assert.equal(competenciaPeloPagamento("2026-11-20"), "2026-11-20");
  assert.equal(competenciaPeloPagamento("2026-11-20T03:00:00+00:00"), "2026-11-20");
  for (const v of [null, undefined, "", "20/11/2026", "lixo"]) {
    assert.throws(() => competenciaPeloPagamento(v), /data de pagamento/i);
  }
});

test("planejarNotas com origem 'pagamento': modo cobrança usa a data do pagamento e mantém as datas dos atendimentos", () => {
  const p = planejarNotas({
    emissaoPor: "cobranca",
    competenciaOrigem: "pagamento",
    dataPagamento: "2026-06-03",
    rateios: [
      { id: 1, valor_aplicado: 100, data: "2026-05-20" },
      { id: 2, valor_aplicado: 80, data: "2026-05-13" },
    ],
  });
  assert.equal(p.length, 1);
  assert.equal(p[0].competencia, "2026-06-03");
  assert.deepEqual(p[0].datasISO, ["2026-05-20", "2026-05-13"]); // a descrição continua com os atendimentos
  assert.equal(p[0].valor, 180);
});

test("planejarNotas com origem 'pagamento': modo sessão dá a mesma competência (data do pagamento) a todas as notas", () => {
  const p = planejarNotas({
    emissaoPor: "sessao",
    competenciaOrigem: "pagamento",
    dataPagamento: "2026-06-03T00:00:00",
    rateios: [
      { id: 7, valor_aplicado: 100, data: "2026-05-20" },
      { id: 8, valor_aplicado: 80.5, data: "2026-05-13" },
    ],
  });
  assert.deepEqual(
    p.map((n) => [n.recebimentoSessao, n.competencia, n.datasISO]),
    [[7, "2026-06-03", ["2026-05-20"]], [8, "2026-06-03", ["2026-05-13"]]],
  );
});

test("planejarNotas com origem 'pagamento' e sem data de pagamento válida: lança", () => {
  const rateios = [{ id: 1, valor_aplicado: 10, data: "2026-05-13" }];
  assert.throws(() => planejarNotas({ emissaoPor: "cobranca", competenciaOrigem: "pagamento", rateios }), /data de pagamento/i);
  assert.throws(() => planejarNotas({ emissaoPor: "sessao", competenciaOrigem: "pagamento", dataPagamento: "x", rateios }), /data de pagamento/i);
});

test("planejarNotas: origem 'atendimentos' (ou omitida) ignora a data do pagamento", () => {
  const rateios = [{ id: 1, valor_aplicado: 10, data: "2026-05-13" }];
  assert.equal(planejarNotas({ emissaoPor: "cobranca", rateios, dataPagamento: "2026-06-03" })[0].competencia, "2026-05-13");
  assert.equal(
    planejarNotas({ emissaoPor: "cobranca", competenciaOrigem: "atendimentos", rateios, dataPagamento: "2026-06-03" })[0].competencia,
    "2026-05-13",
  );
  // sem data de pagamento não há erro quando a origem é 'atendimentos'
  assert.equal(planejarNotas({ emissaoPor: "sessao", competenciaOrigem: "atendimentos", rateios })[0].competencia, "2026-05-13");
});

test("validarCompetencias com origem 'pagamento': data de pagamento futura bloqueia com motivo próprio", () => {
  const futura = { planos: [{ competencia: "2026-11-13" }], hoje: "2026-11-12" };
  assert.deepEqual(validarCompetencias({ ...futura, origem: "pagamento" }), {
    ok: false,
    motivo: MOTIVO_COMPETENCIA_FUTURA_PAGAMENTO,
  });
  assert.match(MOTIVO_COMPETENCIA_FUTURA_PAGAMENTO, /pagamento/i);
  // sem origem (ou 'atendimentos') mantém a mensagem de sessão futura
  assert.equal(validarCompetencias(futura).motivo, MOTIVO_COMPETENCIA_FUTURA);
  assert.equal(validarCompetencias({ ...futura, origem: "atendimentos" }).motivo, MOTIVO_COMPETENCIA_FUTURA);
  // hoje e passado seguem liberados
  assert.deepEqual(validarCompetencias({ planos: [{ competencia: "2026-11-12" }], hoje: "2026-11-12", origem: "pagamento" }), { ok: true });
});

test("responsavelParaTomador: próprio vira paciente; terceiro permanece", () => {
  const proprio = { nome: "Ana", cpf_cnpj: null, paciente_vinculado: 10 };
  const terceiro = { nome: "Mãe", cpf_cnpj: "12345678901", paciente_vinculado: null };
  assert.equal(responsavelParaTomador({ responsavel: proprio, pacienteId: 10 }), null);
  assert.equal(responsavelParaTomador({ responsavel: proprio, pacienteId: "10" }), null);
  assert.equal(responsavelParaTomador({ responsavel: terceiro, pacienteId: 10 }), terceiro);
  assert.equal(responsavelParaTomador({ responsavel: { ...terceiro, paciente_vinculado: 11 }, pacienteId: 10 }).nome, "Mãe");
  assert.equal(responsavelParaTomador({ responsavel: null, pacienteId: 10 }), null);
  const t = escolherTomador({
    responsavel: responsavelParaTomador({ responsavel: proprio, pacienteId: 10 }),
    paciente: { nome: "Ana", cpf: "111.222.333-44" },
  });
  assert.equal(t.origem, "paciente");
  assert.equal(t.documento, "11122233344");
});

test("responsavelParaTomador: responsável vinculado a outro paciente completa CPF pelo cadastro do paciente", () => {
  const resp = { nome: "Ana", cpf_cnpj: null, email: "", telefone: null, paciente_vinculado: 11 };
  const vinculado = { nome: "Ana Paciente", cpf: "111.222.333-44", email: "ana@x.com", telefone: "11999990000" };
  const t = escolherTomador({ responsavel: responsavelParaTomador({ responsavel: resp, pacienteId: 10, pacienteVinculado: vinculado }), paciente: { nome: "Filho", cpf: null } });
  assert.equal(t.origem, "responsavel");
  assert.equal(t.documento, "11122233344");
  assert.equal(t.nome, "Ana");
  assert.equal(t.email, "ana@x.com");
  // o que o responsável tem prevalece
  const completo = responsavelParaTomador({ responsavel: { ...resp, cpf_cnpj: "99988877766" }, pacienteId: 10, pacienteVinculado: vinculado });
  assert.equal(completo.cpf_cnpj, "99988877766");
  // sem paciente vinculado informado, nada muda
  assert.equal(responsavelParaTomador({ responsavel: resp, pacienteId: 10 }), resp);
});

test("itensSemNotaAtiva: modo cobrança e modo sessão", () => {
  const plano = [{ recebimentoSessao: 1 }, { recebimentoSessao: 2 }];
  assert.equal(itensSemNotaAtiva({ emissaoPor: "cobranca", plano: [{ recebimentoSessao: null }], ativas: [] }).length, 1);
  assert.equal(itensSemNotaAtiva({ emissaoPor: "cobranca", plano: [{ recebimentoSessao: null }], ativas: [{ status: "pendente" }] }).length, 0);
  assert.deepEqual(
    itensSemNotaAtiva({ emissaoPor: "sessao", plano, ativas: [{ recebimento_sessao: 1, status: "autorizada" }] }).map((p) => p.recebimentoSessao),
    [2],
  );
});

test("tentativasDoItem: rejeitadas anteriores + 1", () => {
  const existentes = [
    { recebimento_sessao: 1, status: "rejeitada" },
    { recebimento_sessao: 1, status: "rejeitada" },
    { recebimento_sessao: 2, status: "rejeitada" },
    { recebimento_sessao: 2, status: "cancelada" },
  ];
  assert.equal(tentativasDoItem({ emissaoPor: "cobranca", recebimentoSessao: null, existentes }), 4);
  assert.equal(tentativasDoItem({ emissaoPor: "sessao", recebimentoSessao: 1, existentes }), 3);
  assert.equal(tentativasDoItem({ emissaoPor: "sessao", recebimentoSessao: 2, existentes }), 2);
  assert.equal(tentativasDoItem({ emissaoPor: "sessao", recebimentoSessao: 3, existentes }), 1);
});

test("montarPayloadEmissao: descrição completa exata com várias datas", () => {
  const payload = montarPayloadEmissao({
    reserva: { ambiente: "homologacao", serie: "1", numero: 1 },
    fiscal: {},
    plano: { valor: 1, datasISO: ["2026-05-20", "2026-05-13", "2026-05-27"], competencia: "2026-05-27" },
    tomador: { documento: "1", nome: "M" },
    nomeProfissional: " Ana Souza ",
    crp: " 06/12345 ",
  });
  assert.equal(
    payload.descricao_servico,
    "Atendimento(s) psicológico(s) em 13/05/2026, 20/05/2026 e 27/05/2026.\n\nServiço prestado por:\nAna Souza\nCRP: 06/12345",
  );
});

test("montarMensagemWhatsappNota identifica a psicóloga e traz a chave", () => {
  assert.equal(
    montarMensagemWhatsappNota({ nomeProfissional: "Ana Souza", chave: "ABC123" }),
    "Nota fiscal do atendimento com Ana Souza. Chave de acesso: ABC123.",
  );
});

test("normalizarTelefoneWhatsapp: só dígitos, 55 quando faltar, curto vira null", () => {
  assert.equal(normalizarTelefoneWhatsapp("(91) 98191-0295"), "5591981910295");
  assert.equal(normalizarTelefoneWhatsapp("9181910295"), "559181910295");
  assert.equal(normalizarTelefoneWhatsapp("+55 91 98191-0295"), "5591981910295");
  assert.equal(normalizarTelefoneWhatsapp("5591981910295"), "5591981910295");
  assert.equal(normalizarTelefoneWhatsapp("1234"), null);
  assert.equal(normalizarTelefoneWhatsapp(null), null);
});

test("escaparHtml escapa caracteres de marcação", () => {
  assert.equal(escaparHtml(`<b>"A" & 'B'</b>`), "&lt;b&gt;&quot;A&quot; &amp; &#39;B&#39;&lt;/b&gt;");
  assert.equal(escaparHtml(null), "");
});

test("canaisDeEntrega: telefone que não normaliza para WhatsApp é pulado", () => {
  const r = canaisDeEntrega({
    ambiente: "producao",
    tomador: { email: "", telefone: "123456789012345" },
    optInWhatsapp: true,
    jaEnviadoEmail: false,
    jaEnviadoWhatsapp: false,
  });
  assert.equal(r.whatsapp, false);
});

import { rotuloBotaoNota, sessaoDocumentada } from "./nota-fiscal.js";

test("rotuloBotaoNota: so cobranca recebida de nota fiscal", () => {
  const base = { situacao: "recebida", tipoDocumento: "nota_fiscal", notas: [] };
  assert.equal(rotuloBotaoNota(base), "Emitir nota");
  assert.equal(rotuloBotaoNota({ ...base, situacao: "aberta" }), null);
  assert.equal(rotuloBotaoNota({ ...base, situacao: "cancelada" }), null);
  assert.equal(rotuloBotaoNota({ ...base, tipoDocumento: "recibo" }), null);
});

test("rotuloBotaoNota: nota ativa esconde o botao; rejeitada oferece tentar de novo", () => {
  const base = { situacao: "recebida", tipoDocumento: "nota_fiscal" };
  assert.equal(rotuloBotaoNota({ ...base, notas: [{ id: 1, status: "pendente" }] }), null);
  assert.equal(rotuloBotaoNota({ ...base, notas: [{ id: 1, status: "autorizada" }] }), null);
  assert.equal(rotuloBotaoNota({ ...base, notas: [{ id: 1, status: "rejeitada" }] }), "Tentar de novo");
  assert.equal(
    rotuloBotaoNota({ ...base, notas: [{ id: 2, status: "cancelada" }, { id: 1, status: "rejeitada" }] }),
    "Tentar de novo"
  );
});

test("sessaoDocumentada: nota autorizada da cobranca do recebimento da sessao", () => {
  const vinculos = [{ ativa: true, Cobranca: { recebimento: "7", NotaFiscal: [{ status: "autorizada" }] } }];
  assert.equal(sessaoDocumentada({ vinculos, rateios: [{ recebimento: 7, NotaFiscal: [] }] }), true);
  assert.equal(sessaoDocumentada({ vinculos, rateios: [{ recebimento: 8, NotaFiscal: [] }] }), false);
  assert.equal(sessaoDocumentada({ vinculos, rateios: [] }), false);
});

test("sessaoDocumentada: ignora vinculo inativo, nota nao autorizada e cobranca sem recebimento", () => {
  const rateios = [{ recebimento: 7, NotaFiscal: [] }];
  const c = (extra) => [{ ativa: true, Cobranca: { recebimento: 7, NotaFiscal: [{ status: "autorizada" }], ...extra } }];
  assert.equal(sessaoDocumentada({ vinculos: [{ ...c()[0], ativa: false }], rateios }), false);
  assert.equal(sessaoDocumentada({ vinculos: c({ NotaFiscal: [{ status: "pendente" }] }), rateios }), false);
  assert.equal(sessaoDocumentada({ vinculos: c({ recebimento: null }), rateios }), false);
});

test("sessaoDocumentada: nota por sessao autorizada", () => {
  assert.equal(sessaoDocumentada({ vinculos: [], rateios: [{ recebimento: 1, NotaFiscal: [{ status: "autorizada" }] }] }), true);
  assert.equal(sessaoDocumentada({ vinculos: [], rateios: [{ recebimento: 1, NotaFiscal: [{ status: "rejeitada" }] }] }), false);
  assert.equal(sessaoDocumentada({}), false);
});

import { formatarDataHoraSaoPaulo } from "./nota-fiscal.js";

test("rotuloBotaoNota: regra por item", () => {
  const base = { situacao: "recebida", tipoDocumento: "nota_fiscal" };
  const ps = (id, status, rs) => ({ id, status, recebimento_sessao: rs, cobranca: null });
  assert.equal(rotuloBotaoNota({ ...base, notas: [ps(1, "autorizada", 10), ps(2, "rejeitada", 11)] }), "Tentar de novo");
  assert.equal(rotuloBotaoNota({ ...base, notas: [ps(1, "autorizada", 10), ps(2, "pendente", 11)] }), null);
  assert.equal(rotuloBotaoNota({ ...base, notas: [ps(1, "rejeitada", 10), ps(2, "pendente", 11)] }), null);
  assert.equal(rotuloBotaoNota({ ...base, notas: [ps(1, "autorizada", 10), ps(2, "autorizada", 11)] }), null);
  assert.equal(rotuloBotaoNota({ ...base, notas: [ps(1, "rejeitada", 10), ps(2, "autorizada", 10)] }), null);
  assert.equal(rotuloBotaoNota({ ...base, notas: [ps(1, "cancelada", 10)] }), "Emitir nota");
});

test("sessaoDocumentada: cobranca reaberta (recebimento nulo) nao documenta", () => {
  const vinculos = [{ ativa: true, Cobranca: { recebimento: null, NotaFiscal: [{ status: "autorizada" }] } }];
  assert.equal(sessaoDocumentada({ vinculos, rateios: [{ recebimento: null, NotaFiscal: [] }] }), false);
});

test("formatarDataHoraSaoPaulo: converte UTC para Sao Paulo", () => {
  assert.match(formatarDataHoraSaoPaulo("2026-11-13T02:30:00Z"), /12\/11\/2026.*23:30/);
  assert.equal(formatarDataHoraSaoPaulo(null), "");
});

// ---------------------------------------------------------------------------
// Task 6: emissao_por e ativacao da emissao automatica
// ---------------------------------------------------------------------------
import { resolverEmissaoPor, validarAtivacaoEmissaoAutomatica, MOTIVO_CRP_EMISSAO_AUTOMATICA } from "./nota-fiscal.js";

test("resolverEmissaoPor: so vale para nota_fiscal", () => {
  assert.deepEqual(resolverEmissaoPor("recibo", "sessao"), { valor: null });
  assert.deepEqual(resolverEmissaoPor("nenhum", "cobranca"), { valor: null });
  assert.deepEqual(resolverEmissaoPor("nota_fiscal", "sessao"), { valor: "sessao" });
  assert.deepEqual(resolverEmissaoPor("nota_fiscal", "cobranca"), { valor: "cobranca" });
});

test("resolverEmissaoPor: vazio em nota_fiscal deriva do paciente (null); invalido e erro", () => {
  assert.deepEqual(resolverEmissaoPor("nota_fiscal", null), { valor: null });
  assert.deepEqual(resolverEmissaoPor("nota_fiscal", ""), { valor: null });
  assert.deepEqual(resolverEmissaoPor("nota_fiscal", "mensal"), { error: "Forma de emissão da nota inválida." });
});

test("validarAtivacaoEmissaoAutomatica: exige dados fiscais, certificado e CRP", () => {
  const fiscal = { certificado_pfx_cifrado: "x" };
  assert.deepEqual(validarAtivacaoEmissaoAutomatica({ fiscal: null, usuario: { crp: "06/1" } }), {
    ok: false,
    motivo: MOTIVOS.semDadosFiscais,
  });
  assert.equal(validarAtivacaoEmissaoAutomatica({ fiscal: {}, usuario: { crp: "06/1" } }).motivo, MOTIVOS.certificadoAusente);
  assert.equal(
    validarAtivacaoEmissaoAutomatica({ fiscal, usuario: { crp: "  " } }).motivo,
    "Cadastre seu CRP em Meus Dados para ativar a emissão automática.",
  );
  assert.equal(validarAtivacaoEmissaoAutomatica({ fiscal, usuario: null }).motivo, MOTIVO_CRP_EMISSAO_AUTOMATICA);
  assert.deepEqual(validarAtivacaoEmissaoAutomatica({ fiscal, usuario: { crp: "06/12345" } }), { ok: true });
});

import { pendenciaParaGravar, MOTIVO_CERTIFICADO_VENCIDO_ATIVACAO } from "./nota-fiscal.js";

test("validarAtivacaoEmissaoAutomatica: rejeita certificado vencido (hoje em Sao Paulo)", () => {
  const usuario = { crp: "06/12345" };
  const venceu = { certificado_pfx_cifrado: "x", certificado_validade: "2026-11-11" };
  assert.equal(
    validarAtivacaoEmissaoAutomatica({ fiscal: venceu, usuario, hoje: "2026-11-12" }).motivo,
    MOTIVO_CERTIFICADO_VENCIDO_ATIVACAO,
  );
  assert.equal(
    MOTIVO_CERTIFICADO_VENCIDO_ATIVACAO,
    "Certificado digital vencido. Envie um novo antes de ativar a emissão automática.",
  );
  // Vence hoje ainda vale; sem validade informada não bloqueia.
  const venceHoje = { certificado_pfx_cifrado: "x", certificado_validade: "2026-11-12" };
  assert.deepEqual(validarAtivacaoEmissaoAutomatica({ fiscal: venceHoje, usuario, hoje: "2026-11-12" }), { ok: true });
  assert.deepEqual(
    validarAtivacaoEmissaoAutomatica({ fiscal: { certificado_pfx_cifrado: "x" }, usuario, hoje: "2026-11-12" }),
    { ok: true },
  );
});

test("pendenciaParaGravar: texto sem nota, null com nota, undefined sem nada", () => {
  assert.equal(pendenciaParaGravar({ notas: [], pendencia: "Falta o CRP." }), "Falta o CRP.");
  assert.equal(pendenciaParaGravar({ notas: [{ id: 1, status: "rejeitada" }], pendencia: "x" }), null);
  assert.equal(pendenciaParaGravar({ notas: [{ id: 1 }] }), null);
  assert.equal(pendenciaParaGravar({ notas: [] }), undefined);
  assert.equal(pendenciaParaGravar({ notas: [], pendencia: "  " }), undefined);
});

test("notaVerificavelNaSefin: só pendente com erro incerto ou parada há mais de 10 min", () => {
  const agora = Date.parse("2026-11-14T12:00:00Z");
  assert.equal(notaVerificavelNaSefin({ status: "pendente", ultimo_erro: "Aguardando confirmação" }, agora), true);
  assert.equal(notaVerificavelNaSefin({ status: "pendente", ultimo_erro: null, created_at: "2026-11-14T11:00:00Z" }, agora), true);
  assert.equal(notaVerificavelNaSefin({ status: "pendente", ultimo_erro: null, created_at: "2026-11-14T11:55:00Z" }, agora), false);
  assert.equal(notaVerificavelNaSefin({ status: "pendente" }, agora), false);
  assert.equal(notaVerificavelNaSefin({ status: "autorizada", ultimo_erro: "x" }, agora), false);
  assert.equal(notaVerificavelNaSefin({ status: "rejeitada", ultimo_erro: "x" }, agora), false);
  assert.equal(notaVerificavelNaSefin(null, agora), false);
});

test("decidirVerificacaoSefin: encontrada autoriza, nao_encontrada libera, resto mantém", () => {
  assert.equal(decidirVerificacaoSefin({ situacao: "encontrada", chave_acesso: "A".repeat(50) }), "autorizar");
  assert.equal(decidirVerificacaoSefin({ situacao: "encontrada" }), "manter");
  assert.equal(decidirVerificacaoSefin({ situacao: "nao_encontrada" }), "liberar");
  assert.equal(decidirVerificacaoSefin({ situacao: "incerta" }), "manter");
  assert.equal(decidirVerificacaoSefin({}), "manter");
  assert.equal(decidirVerificacaoSefin(null), "manter");
});

test("montarAtualizacaoVerificadaAutorizada: grava chave, xml, pdf e limpa o erro", () => {
  const xml = "<NFSe/>";
  const col = montarAtualizacaoVerificadaAutorizada({
    dps_id: "DPS1",
    chave_acesso: "K".repeat(50),
    xml_nfse_base64: Buffer.from(xml).toString("base64"),
    pdf_base64: "PDF",
  });
  assert.equal(col.status, "autorizada");
  assert.equal(col.chave_acesso, "K".repeat(50));
  assert.equal(col.xml_nfse, xml);
  assert.equal(col.pdf_base64, "PDF");
  assert.equal(col.ultimo_erro, null);
  assert.equal(col.erros, null);
  const sem = montarAtualizacaoVerificadaAutorizada({ chave_acesso: "K" });
  assert.equal(sem.xml_nfse, null);
  assert.equal(sem.pdf_base64, null);
});

test("montarAtualizacaoVerificadaNaoEmitida: rejeitada com mensagem clara", () => {
  assert.deepEqual(montarAtualizacaoVerificadaNaoEmitida({ dps_id: "DPS1" }), {
    status: "rejeitada",
    dps_id: "DPS1",
    ultimo_erro: MENSAGEM_VERIFICADA_NAO_EMITIDA,
  });
  assert.equal(montarAtualizacaoVerificadaNaoEmitida({}).dps_id, undefined);
});

// ---------------------------------------------------------------------------
// Descrição com o paciente (nota no nome do responsável financeiro)
// ---------------------------------------------------------------------------

test("formatarListaDatasCompacta: mesmo mês vira dias + mês/ano no fim", () => {
  assert.equal(formatarListaDatasCompacta(["2026-03-03", "2026-03-10", "2026-03-17", "2026-03-24"]), "03, 10, 17 e 24/03/2026");
  assert.equal(formatarListaDatasCompacta(["2026-03-10", "2026-03-03"]), "03 e 10/03/2026");
  assert.equal(formatarListaDatasCompacta(["2026-03-03"]), "03/03/2026");
});

test("formatarListaDatasCompacta: ordena, remove repetidas e, ao cruzar meses, usa as datas completas", () => {
  assert.equal(formatarListaDatasCompacta(["2026-03-10", "2026-03-03", "2026-03-10"]), "03 e 10/03/2026");
  assert.equal(formatarListaDatasCompacta(["2026-03-03", "2026-02-24"]), "24/02/2026 e 03/03/2026");
  assert.equal(formatarListaDatasCompacta(["2026-12-29", "2027-01-05", "2026-12-22"]), "22/12/2026, 29/12/2026 e 05/01/2027");
  assert.equal(formatarListaDatasCompacta([]), "");
});

test("formatarCpf: 11 dígitos ganham máscara; o resto sai como está (aparado) e vazio vira vazio", () => {
  assert.equal(formatarCpf("52998224725"), "529.982.247-25");
  assert.equal(formatarCpf(" 529.982.247-25 "), "529.982.247-25");
  assert.equal(formatarCpf("123"), "123");
  assert.equal(formatarCpf(""), "");
  assert.equal(formatarCpf(null), "");
  assert.equal(formatarCpf(undefined), "");
});

const helena = { id: 1, nome: "Helena Prado Souza", cpf: "529.982.247-25", naoImprimir: false };
const joao = { id: 2, nome: "João Pedro Alves", cpf: "11122233344", naoImprimir: false };
const profissional = { nomeProfissional: "Ana Souza", crp: "06/12345" };

test("montarDescricaoNotaComPaciente: o modelo do cliente em uma linha, com espaço entre os campos", () => {
  assert.equal(
    montarDescricaoNotaComPaciente({
      datasISO: ["2026-03-03", "2026-03-10", "2026-03-17", "2026-03-24"],
      pacientes: [helena],
      ...profissional,
    }),
    "Atendimento(s) psicológico(s) em 03, 10, 17 e 24/03/2026 Atendimento ao(à) Sr.(a):  Helena Prado Souza CPF:  529.982.247-25 Serviço prestado por: Ana Souza CRP: 06/12345",
  );
});

test("montarDescricaoNotaComPaciente: paciente sem CPF sai só com o nome", () => {
  const texto = montarDescricaoNotaComPaciente({
    datasISO: ["2026-03-03"],
    pacientes: [{ ...helena, cpf: null }],
    ...profissional,
  });
  assert.equal(
    texto,
    "Atendimento(s) psicológico(s) em 03/03/2026 Atendimento ao(à) Sr.(a):  Helena Prado Souza Serviço prestado por: Ana Souza CRP: 06/12345",
  );
});

test("montarDescricaoNotaComPaciente: vários pacientes separados por ponto e vírgula, CPF só de quem tem", () => {
  const texto = montarDescricaoNotaComPaciente({
    datasISO: ["2026-03-03", "2026-03-10"],
    pacientes: [helena, { ...joao, cpf: "" }, { ...joao, id: 3, nome: "Maria Souza", cpf: "11122233344" }],
    ...profissional,
  });
  assert.ok(
    texto.includes(
      "Sr.(a):  Helena Prado Souza CPF:  529.982.247-25; João Pedro Alves; Maria Souza CPF:  111.222.333-44 Serviço prestado por:",
    ),
    texto,
  );
});

const entradaDescricao = { datasISO: ["2026-03-03", "2026-03-10"], ...profissional };

test("descricaoDaNota: responsável financeiro e paciente sem a flag -> descrição com o paciente", () => {
  assert.equal(
    descricaoDaNota({ tomadorOrigem: "responsavel", pacientes: [helena], ...entradaDescricao }),
    montarDescricaoNotaComPaciente({ pacientes: [helena], ...entradaDescricao }),
  );
});

test("descricaoDaNota: paciente com a flag 'não imprimir' -> descrição padrão", () => {
  assert.equal(
    descricaoDaNota({ tomadorOrigem: "responsavel", pacientes: [{ ...helena, naoImprimir: true }], ...entradaDescricao }),
    montarDescricaoNota(entradaDescricao),
  );
});

test("descricaoDaNota: nota no nome do próprio paciente -> descrição padrão", () => {
  assert.equal(
    descricaoDaNota({ tomadorOrigem: "paciente", pacientes: [helena], ...entradaDescricao }),
    montarDescricaoNota(entradaDescricao),
  );
});

test("descricaoDaNota: sem pacientes ou sem origem do tomador -> descrição padrão", () => {
  const padrao = montarDescricaoNota(entradaDescricao);
  assert.equal(descricaoDaNota({ tomadorOrigem: "responsavel", pacientes: [], ...entradaDescricao }), padrao);
  assert.equal(descricaoDaNota({ tomadorOrigem: "responsavel", pacientes: undefined, ...entradaDescricao }), padrao);
  assert.equal(descricaoDaNota({ tomadorOrigem: undefined, pacientes: [helena], ...entradaDescricao }), padrao);
});

test("descricaoDaNota: basta um paciente com a flag para a nota inteira usar a descrição padrão", () => {
  assert.equal(
    descricaoDaNota({
      tomadorOrigem: "responsavel",
      pacientes: [helena, { ...joao, naoImprimir: true }],
      ...entradaDescricao,
    }),
    montarDescricaoNota(entradaDescricao),
  );
  assert.ok(
    descricaoDaNota({ tomadorOrigem: "responsavel", pacientes: [helena, joao], ...entradaDescricao }).includes("João Pedro Alves"),
  );
});

test("descricaoDaNota: cobrança da mãe e do filho cita os dois, seja qual for a origem do tomador", () => {
  const mae = { ...helena, id: 1 };
  const filho = { ...joao, id: 2 };
  const comOsDois = montarDescricaoNotaComPaciente({ pacientes: [mae, filho], ...entradaDescricao });
  for (const tomadorOrigem of ["paciente", "responsavel"]) {
    assert.equal(descricaoDaNota({ tomadorOrigem, tomadorPacienteId: 1, pacientes: [mae, filho], ...entradaDescricao }), comOsDois);
  }
});

test("descricaoDaNota: nota por sessão cita só o atendido que não é o tomador", () => {
  const mae = { ...helena, id: 1 };
  const filho = { ...joao, id: 2 };
  const nota = (p) => descricaoDaNota({ tomadorOrigem: "paciente", tomadorPacienteId: 1, pacientes: [p], ...entradaDescricao });
  assert.equal(nota(mae), montarDescricaoNota(entradaDescricao));
  assert.equal(nota(filho), montarDescricaoNotaComPaciente({ pacientes: [filho], ...entradaDescricao }));
  assert.equal(nota({ ...filho, naoImprimir: true }), montarDescricaoNota(entradaDescricao));
});

test("planejarNotas: modo cobrança junta os pacientes sem repetir, na ordem das sessões", () => {
  const p = planejarNotas({
    emissaoPor: "cobranca",
    rateios: [
      { id: 1, valor_aplicado: 100, data: "2026-05-20", paciente: joao },
      { id: 2, valor_aplicado: 100, data: "2026-05-06", paciente: helena },
      { id: 3, valor_aplicado: 100, data: "2026-05-13", paciente: joao },
    ],
  });
  assert.deepEqual(p[0].pacientes, [helena, joao]);
  assert.deepEqual(p[0].datasISO, ["2026-05-20", "2026-05-06", "2026-05-13"]); // datas seguem como antes
});

test("planejarNotas: modo sessão leva o paciente da própria sessão em cada nota", () => {
  const p = planejarNotas({
    emissaoPor: "sessao",
    rateios: [
      { id: 7, valor_aplicado: 100, data: "2026-05-20", paciente: joao },
      { id: 8, valor_aplicado: 80, data: "2026-05-13", paciente: helena },
    ],
  });
  assert.deepEqual(p.map((n) => n.pacientes), [[joao], [helena]]);
});

test("planejarNotas: rateio sem dados do paciente deixa a lista vazia", () => {
  const rateios = [{ id: 1, valor_aplicado: 10, data: "2026-05-13" }];
  assert.deepEqual(planejarNotas({ emissaoPor: "cobranca", rateios })[0].pacientes, []);
  assert.deepEqual(planejarNotas({ emissaoPor: "sessao", rateios })[0].pacientes, []);
});

test("montarPayloadEmissao: nota no nome do responsável leva o paciente na descrição; do paciente, não", () => {
  const base = {
    reserva: { ambiente: "producao", serie: "1", numero: 11 },
    fiscal: {},
    plano: { valor: 100, datasISO: ["2026-03-03", "2026-03-10"], competencia: "2026-03-10", pacientes: [helena] },
    nomeProfissional: " Ana Souza ",
    crp: " 06/12345 ",
  };
  const comResponsavel = montarPayloadEmissao({ ...base, tomador: { documento: "1", nome: "Marta", origem: "responsavel" } });
  assert.equal(
    comResponsavel.descricao_servico,
    "Atendimento(s) psicológico(s) em 03 e 10/03/2026 Atendimento ao(à) Sr.(a):  Helena Prado Souza CPF:  529.982.247-25 Serviço prestado por: Ana Souza CRP: 06/12345",
  );
  const doPaciente = montarPayloadEmissao({ ...base, tomador: { documento: "1", nome: "Helena", origem: "paciente" } });
  assert.equal(
    doPaciente.descricao_servico,
    "Atendimento(s) psicológico(s) em 03/03/2026 e 10/03/2026.\n\nServiço prestado por:\nAna Souza\nCRP: 06/12345",
  );
});

import {
  validarCompetenciaInformada,
  aplicarCompetenciaInformada,
  competenciasDistintasDoPlano,
  planejarNotas as planejarParaCompetencia,
} from "./nota-fiscal.js";

test("validarCompetenciaInformada: vazio usa a regra automática", () => {
  for (const v of [undefined, null, "", "  "]) {
    assert.deepEqual(validarCompetenciaInformada(v, "2026-12-10"), { ok: true, data: null });
  }
});

test("validarCompetenciaInformada: data válida, hoje e anterior", () => {
  assert.deepEqual(validarCompetenciaInformada("2026-12-01", "2026-12-10"), { ok: true, data: "2026-12-01" });
  assert.deepEqual(validarCompetenciaInformada("2026-12-10", "2026-12-10"), { ok: true, data: "2026-12-10" });
});

test("validarCompetenciaInformada: formato ruim, data impossível e futura", () => {
  assert.equal(validarCompetenciaInformada("10/12/2026", "2026-12-10").ok, false);
  assert.equal(validarCompetenciaInformada("2026-12-1", "2026-12-10").ok, false);
  assert.equal(validarCompetenciaInformada("2026-02-31", "2026-12-10").ok, false);
  const futura = validarCompetenciaInformada("2026-12-11", "2026-12-10");
  assert.equal(futura.ok, false);
  assert.match(futura.motivo, /futura/);
});

const rateiosComp = [
  { id: 1, valor_aplicado: 100, data: "2026-11-03", paciente: null },
  { id: 2, valor_aplicado: 100, data: "2026-11-10", paciente: null },
];

test("aplicarCompetenciaInformada: vale para todos os itens nos dois modos", () => {
  for (const emissaoPor of ["cobranca", "sessao"]) {
    const plano = planejarParaCompetencia({ emissaoPor, rateios: rateiosComp });
    const novo = aplicarCompetenciaInformada(plano, "2026-12-05");
    assert.equal(novo.length, plano.length);
    assert.ok(novo.every((p) => p.competencia === "2026-12-05"));
  }
});

test("aplicarCompetenciaInformada: sem data o plano fica intacto", () => {
  const plano = planejarParaCompetencia({ emissaoPor: "sessao", rateios: rateiosComp });
  assert.equal(aplicarCompetenciaInformada(plano, null), plano);
  assert.deepEqual(competenciasDistintasDoPlano(plano), ["2026-11-03", "2026-11-10"]);
  const unico = planejarParaCompetencia({ emissaoPor: "cobranca", rateios: rateiosComp });
  assert.deepEqual(competenciasDistintasDoPlano(unico), ["2026-11-10"]);
});

import { competenciaParaEnviar } from "./nota-fiscal.js";

test("competenciaParaEnviar: só data mudada pelo usuário vira ajuste", () => {
  assert.equal(competenciaParaEnviar("2026-11-10", "2026-11-10"), "");
  assert.equal(competenciaParaEnviar("", "2026-11-10"), "");
  assert.equal(competenciaParaEnviar("2026-11-20", "2026-11-10"), "2026-11-20");
  assert.equal(competenciaParaEnviar("2026-11-20", ""), "2026-11-20");
});

test("validarCompetenciaInformada: rejeita data anterior a 2000", () => {
  assert.equal(validarCompetenciaInformada("1999-12-31", "2026-12-10").ok, false);
  assert.equal(validarCompetenciaInformada("2000-01-01", "2026-12-10").ok, true);
});
