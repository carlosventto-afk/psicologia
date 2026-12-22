// Agrupamento puro dos pagamentos de sessão em recibos do Receita Saúde.
// Recebe as linhas de resolverRecebimentoSessao (lib/data/carne-leao.js) e devolve
// um grupo por (recebimento, paciente): é cada grupo que vira um recibo. Imports
// relativos, para rodar sob `node --test` sem o alias "@/".

import { paraCentavos } from "../cobranca.js";
import { STATUS_QUE_OCUPAM } from "./constantes.js";

// Recibo que deixa a linha de volta à mão do profissional: com erro ou cancelado, a linha pode
// ser exportada no arquivo do Carnê-Leão. Complemento de STATUS_QUE_OCUPAM nos status da tabela
// ReciboReceitaSaude (migration 20261221000001).
const STATUS_QUE_LIBERAM = ["erro", "cancelado"];

// A exportação do Carnê-Leão deve deixar de fora a linha presa a um recibo ativo da Rebots
// (fila, processando, emitido, cancelando), senão o mesmo pagamento é declarado por Rebots e por
// arquivo. Recibo com erro ou cancelado não prende a linha.
//
// Conservadora de propósito: com recibo ligado (reciboId) mas status que não veio (embed nulo
// por RLS ou corrida) ou que o código não conhece, a linha conta como presa. Deixá-la fora do
// arquivo custa uma conferência; exportá-la duplica a declaração.
//
// Recibo de sandbox (reciboAmbiente === "sandbox") não tem validade fiscal e a spec o deixa fora
// da exportação e dos totais: nunca prende a linha, em nenhum status; senão quem testa em
// sandbox, ou depois passa à produção, perderia pagamentos reais do arquivo. reciboAmbiente é
// opcional: ausente (ou desconhecido) com recibo ativo continua preso, pela mesma regra.
// Recebe a linha de resolverRecebimentoSessao (lib/data/carne-leao.js):
// { reciboId, reciboStatus, reciboAmbiente }.
export function linhaOcupadaPorRecibo(linha) {
  if (linha?.reciboId == null) return false;
  if (linha.reciboAmbiente === "sandbox") return false;
  if (STATUS_QUE_OCUPAM.includes(linha.reciboStatus)) return true;
  return !STATUS_QUE_LIBERAM.includes(linha.reciboStatus);
}

// Ignora o que não pode virar recibo agora:
//  - reciboId: já tem recibo, em qualquer status. Recibo cancelado ou com erro
//    definitivo nunca volta sozinho; só por "Emitir de novo".
//  - jaGerado: já entrou no arquivo do Carnê-Leão.
//  - dataPagamento anterior a desdeData: pagamento de antes de ligar a emissão.
function podeEntrar(linha, desdeData) {
  if (linha.reciboId != null) return false;
  if (linha.jaGerado) return false;
  return String(linha.dataPagamento) >= String(desdeData);
}

// opcoes.desdeData: "YYYY-MM-DD". A ordem dos grupos segue a da primeira linha de
// cada um, e a das linhas dentro do grupo, a da entrada.
export function agruparEmRecibos(linhas, { desdeData }) {
  const porChave = new Map();

  for (const linha of linhas ?? []) {
    if (!podeEntrar(linha, desdeData)) continue;

    const chave = `${linha.recebimentoId}:${linha.pacienteId}`;
    let grupo = porChave.get(chave);
    if (!grupo) {
      grupo = {
        recebimentoId: linha.recebimentoId,
        pacienteId: linha.pacienteId,
        linhaIds: [],
        centavos: 0,
        dataPagamento: linha.dataPagamento,
        datasAtendimento: [],
        cpfPagador: linha.cpfPagador,
        cpfBeneficiario: linha.cpfBeneficiario,
        pagadorNome: linha.pagadorNome,
        pagadorEmail: linha.pagadorEmail ?? null,
        pagadorTelefone: linha.pagadorTelefone ?? null,
      };
      porChave.set(chave, grupo);
    }

    grupo.linhaIds.push(linha.pagamentoId);
    grupo.centavos += paraCentavos(linha.valor);
    grupo.datasAtendimento.push(linha.dataAtendimento);
  }

  // Dinheiro somado em centavos inteiros; sai em reais.
  const grupos = [...porChave.values()].map(({ centavos, ...grupo }) => ({
    ...grupo,
    valor: centavos / 100,
  }));
  return { grupos };
}
