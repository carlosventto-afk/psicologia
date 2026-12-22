// Agrupamento puro dos pagamentos de sessão em recibos do Receita Saúde.
// Recebe as linhas de resolverRecebimentoSessao (lib/data/carne-leao.js) e devolve
// um grupo por (recebimento, paciente): é cada grupo que vira um recibo. Imports
// relativos, para rodar sob `node --test` sem o alias "@/".

import { paraCentavos } from "../cobranca.js";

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
