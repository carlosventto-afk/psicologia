// Detalhes da rejeição (ou do resultado incerto) de uma NotaFiscal, a partir de
// `erros` (jsonb gravado pelo nfse-service) e `ultimo_erro`.

const texto = (v) => {
  const s = typeof v === "string" ? v.trim() : "";
  return s || null;
};

// Mensagem original da SEFIN: descricao_original + complemento, sem repetir.
function mensagemSefin(erro) {
  const partes = [texto(erro.descricao_original), texto(erro.complemento)].filter(Boolean);
  return [...new Set(partes)].join(" ") || null;
}

export function errosDaNota(nota) {
  const erros = Array.isArray(nota?.erros) ? nota.erros : [];
  if (erros.length > 0) {
    return erros.map((e) => {
      const codigo = texto(e?.codigo);
      return {
        codigo: codigo === "?" ? null : codigo,
        titulo: texto(e?.titulo),
        explicacao: texto(e?.explicacao),
        acaoSugerida: texto(e?.acao_sugerida),
        mensagemSefin: mensagemSefin(e ?? {}),
      };
    });
  }
  const ultimo = texto(nota?.ultimo_erro);
  if (!ultimo) return [];
  return [{ codigo: null, titulo: null, explicacao: ultimo, acaoSugerida: null, mensagemSefin: null }];
}

const STATUS_COM_XML_ENVIADO = ["rejeitada", "pendente"];

export function podeBaixarXmlEnviado(nota) {
  return Boolean(nota) && STATUS_COM_XML_ENVIADO.includes(nota.status) && Boolean(texto(nota.xml_dps));
}

export function nomeArquivoXmlEnviado({ serie, numero }) {
  return `DPS-${serie}-${numero}-enviada.xml`;
}
