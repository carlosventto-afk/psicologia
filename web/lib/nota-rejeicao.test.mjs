import test from "node:test";
import assert from "node:assert/strict";
import { errosDaNota, podeBaixarXmlEnviado, nomeArquivoXmlEnviado } from "./nota-rejeicao.js";

const COMPLEMENTO =
  "The element 'infDPS' in namespace 'http://www.sped.fazenda.gov.br/nfse' has invalid child element 'finNFSe'.";

test("errosDaNota: erro completo junta descricao_original e complemento", () => {
  const [e] = errosDaNota({
    erros: [
      {
        codigo: "E1235",
        titulo: "Estrutura do XML inválida",
        explicacao: "O documento enviado não segue o formato esperado pela SEFIN.",
        acao_sugerida: "Contate o suporte.",
        descricao_original: "Falha no esquema XML do DF-e.",
        complemento: COMPLEMENTO,
      },
    ],
  });
  assert.equal(e.codigo, "E1235");
  assert.equal(e.titulo, "Estrutura do XML inválida");
  assert.equal(e.acaoSugerida, "Contate o suporte.");
  assert.equal(e.mensagemSefin, `Falha no esquema XML do DF-e. ${COMPLEMENTO}`);
});

test("errosDaNota: erro antigo sem campos novos vira null", () => {
  const [e] = errosDaNota({ erros: [{ codigo: "E0714", titulo: "Assinatura", explicacao: "x" }] });
  assert.equal(e.acaoSugerida, null);
  assert.equal(e.mensagemSefin, null);
});

test("errosDaNota: codigo '?' e strings vazias viram null", () => {
  const [e] = errosDaNota({ erros: [{ codigo: "?", titulo: "Falha", explicacao: "", acao_sugerida: "  " }] });
  assert.equal(e.codigo, null);
  assert.equal(e.explicacao, null);
  assert.equal(e.acaoSugerida, null);
});

test("errosDaNota: mensagem da SEFIN sem repetição", () => {
  const [igual] = errosDaNota({ erros: [{ descricao_original: "A", complemento: "A" }] });
  assert.equal(igual.mensagemSefin, "A");
  const [so] = errosDaNota({ erros: [{ descricao_original: "", complemento: "B" }] });
  assert.equal(so.mensagemSefin, "B");
});

test("errosDaNota: vários erros na ordem", () => {
  const lista = errosDaNota({ erros: [{ codigo: "E1" }, { codigo: "E2" }] });
  assert.deepEqual(lista.map((e) => e.codigo), ["E1", "E2"]);
});

test("errosDaNota: sem erros usa ultimo_erro", () => {
  const lista = errosDaNota({ erros: null, ultimo_erro: "Verificado na SEFIN: a nota não foi emitida." });
  assert.equal(lista.length, 1);
  assert.equal(lista[0].explicacao, "Verificado na SEFIN: a nota não foi emitida.");
  assert.equal(lista[0].titulo, null);
});

test("errosDaNota: nada para mostrar", () => {
  assert.deepEqual(errosDaNota({ erros: null, ultimo_erro: null }), []);
  assert.deepEqual(errosDaNota(null), []);
});

test("podeBaixarXmlEnviado só para rejeitada/pendente com XML", () => {
  assert.equal(podeBaixarXmlEnviado({ status: "rejeitada", xml_dps: "<DPS/>" }), true);
  assert.equal(podeBaixarXmlEnviado({ status: "pendente", xml_dps: "<DPS/>" }), true);
  assert.equal(podeBaixarXmlEnviado({ status: "rejeitada", xml_dps: null }), false);
  assert.equal(podeBaixarXmlEnviado({ status: "autorizada", xml_dps: "<DPS/>" }), false);
  assert.equal(podeBaixarXmlEnviado({ status: "cancelada", xml_dps: "<DPS/>" }), false);
  assert.equal(podeBaixarXmlEnviado(null), false);
});

test("nomeArquivoXmlEnviado", () => {
  assert.equal(nomeArquivoXmlEnviado({ serie: "1", numero: 13 }), "DPS-1-13-enviada.xml");
});
