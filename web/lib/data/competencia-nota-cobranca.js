import { hojeSaoPaulo } from "@/lib/cobranca";
import { createClient } from "@/lib/supabase/server";
import { planejarNotas, origemDaCompetencia, competenciasDistintasDoPlano } from "@/lib/nota-fiscal";

// Competência (YYYY-MM-DD) que a emissão usaria hoje para a cobrança, para pré-preencher o campo
// da tela. null = sem valor único (uma nota por sessão com datas diferentes) ou não foi possível
// calcular; nesse caso o campo fica vazio e vale a regra automática. Nunca lança.
// Mesma consulta e mesma regra de emitirNotasDaCobranca (lib/nfse-emissao.js).
export async function competenciaPadraoDaCobranca(cobrancaId) {
  try {
    const supabase = await createClient();
    const { data: cobranca } = await supabase
      .from("Cobranca")
      .select("id, owner, emissao_por, recebimento")
      .eq("id", cobrancaId)
      .maybeSingle();
    if (!cobranca?.recebimento) return null;

    const { data: linhas, error } = await supabase
      .from("RecebimentoSessao")
      .select("id, valor_aplicado, Sessao(data, Paciente(id, nome, cpf, nao_imprimir_na_nota)), Recebimento(data_recebimento)")
      .eq("recebimento", cobranca.recebimento)
      .order("id");
    if (error || !linhas?.length) return null;

    const rateios = linhas.map((l) => {
      const p = l.Sessao?.Paciente;
      return {
        id: l.id,
        valor_aplicado: l.valor_aplicado,
        data: l.Sessao?.data ?? null,
        dataPagamento: l.Recebimento?.data_recebimento ?? null,
        paciente: p ? { id: p.id, nome: p.nome, cpf: p.cpf, naoImprimir: p.nao_imprimir_na_nota === true } : null,
      };
    });

    const { data: fiscal, error: erroFiscal } = await supabase
      .from("DadosFiscaisProfissional")
      .select("*")
      .eq("owner", cobranca.owner)
      .maybeSingle();
    if (erroFiscal) return null;

    const plano = planejarNotas({
      emissaoPor: cobranca.emissao_por === "sessao" ? "sessao" : "cobranca",
      rateios,
      competenciaOrigem: origemDaCompetencia(fiscal),
      dataPagamento: rateios[0]?.dataPagamento,
    });
    const distintas = competenciasDistintasDoPlano(plano);
    // Padrão futuro passaria do `max` do campo: deixa vazio.
    return distintas.length === 1 && distintas[0] <= hojeSaoPaulo() ? distintas[0] : null;
  } catch {
    return null;
  }
}
