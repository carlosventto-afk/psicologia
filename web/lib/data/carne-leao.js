import { createClient } from "@/lib/supabase/server";
import { normalizarIdsLista } from "@/lib/normalizar-ids";
import { cpfValido } from "@/lib/carne-leao-txt";
import { formatarNomePaciente } from "@/lib/formatar-nome-paciente";
import { documentoDoRecebimento } from "@/lib/cobranca";
import { responsavelParaTomador, normalizarTelefoneWhatsapp } from "@/lib/nota-fiscal";
import { lerEmPaginas } from "@/lib/ler-em-paginas";
import { linhaOcupadaPorRecibo } from "../receita-saude/agrupamento.js";

// pagamentoId aqui é o id de RecebimentoSessao (nao mais PagamentoSessao) —
// nome do campo mantido de proposito pra nao exigir mudanca nos 3
// consumidores que so repassam esse id sem exibir o nome do campo.
//
// recebimento e recibo_receita_saude (ids) e os contatos (email, telefone) servem
// ao Receita Saúde: agrupar as linhas em recibos e avisar quem pagou. O embed Recibo traz
// só o status e o ambiente do recibo da Rebots (FK recibo_receita_saude): é com eles que a
// exportação do Carnê-Leão deixa de fora a linha que já tem recibo ativo em produção
// (linhaOcupadaPorRecibo); recibo de sandbox não tem validade fiscal e não prende a linha.
const SELECT_RECEBIMENTO_SESSAO =
  "id, valor_aplicado, carne_leao_gerado_em, recebimento, recibo_receita_saude, Recibo:ReciboReceitaSaude!recibo_receita_saude(status, ambiente), Recebimento!inner(data_recebimento, Cobranca(tipo_documento), ResponsavelFinanceiro:responsavel_financeiro(nome, cpf_cnpj, email, telefone, paciente_vinculado, Paciente:paciente_vinculado(cpf, email, telefone))), Sessao!inner(data, Paciente!inner(id, nome, apelido, cpf, documento, email, telefone))";

// Recebimento de cobranca segue o documento dela; avulso, o cadastro do paciente.
// O documento depende de duas tabelas, entao o filtro e feito aqui e nao na consulta.
function usaReceitaSaude(rs) {
  return (
    documentoDoRecebimento({
      cobranca: rs.Recebimento.Cobranca?.[0] ?? null,
      documentoPaciente: rs.Sessao.Paciente.documento,
    }) === "recibo"
  );
}

function elegivel(p) {
  return cpfValido(p.cpfPagador) && cpfValido(p.cpfBeneficiario);
}

const aparar = (v) => String(v ?? "").trim();
const comoNumero = (v) => (v == null ? null : Number(v));

// Contato de quem paga, na mesma ordem de destinatarioDaCobranca e
// telefoneDeQuemPaga (lib/cobranca-envio.js): o do responsável vale sempre; na
// falta, o da ficha do paciente vinculado a ele; e, se quem paga é o próprio
// paciente, o dele.
function contatoDeQuemPaga({ responsavel, paciente, ehProprio }) {
  const candidatos = [
    { email: responsavel?.email, telefone: responsavel?.telefone },
    { email: responsavel?.Paciente?.email, telefone: responsavel?.Paciente?.telefone },
  ];
  if (ehProprio) candidatos.push({ email: paciente.email, telefone: paciente.telefone });

  const pagadorEmail = candidatos.map((c) => aparar(c.email)).find(Boolean) ?? null;
  const telefone = candidatos.map((c) => c.telefone).find((t) => normalizarTelefoneWhatsapp(t) !== null);
  return { pagadorEmail, pagadorTelefone: telefone ?? null };
}

export function resolverRecebimentoSessao(rs) {
  const paciente = rs.Sessao.Paciente;
  const responsavel = rs.Recebimento.ResponsavelFinanceiro;
  // "proprio" = o responsavel financeiro do recebimento é o auto-provisionado
  // do proprio paciente (aponta pra ele mesmo) — nesse caso o CPF certo é o
  // do Paciente, já que o ResponsavelFinanceiro "proprio" nunca tem cpf_cnpj
  // preenchido (só nome, ver Tasks 4/17/27).
  const ehProprio = responsavel?.paciente_vinculado === paciente.id;
  // Pagador que e outro paciente: sem CPF no responsavel, vale o do cadastro dele.
  const pagador = responsavelParaTomador({
    responsavel,
    pacienteId: paciente.id,
    pacienteVinculado: responsavel?.Paciente,
  });
  const cpfPagador = ehProprio ? paciente.cpf || null : pagador?.cpf_cnpj || null;

  return {
    pagamentoId: rs.id,
    valor: rs.valor_aplicado,
    dataPagamento: rs.Recebimento.data_recebimento,
    dataAtendimento: rs.Sessao.data,
    pacienteNome: formatarNomePaciente(paciente.nome, paciente.apelido),
    pagadorNome: ehProprio || !responsavel?.nome ? formatarNomePaciente(paciente.nome, paciente.apelido) : responsavel.nome,
    cpfPagador,
    cpfBeneficiario: paciente.cpf || null,
    jaGerado: rs.carne_leao_gerado_em,
    recebimentoId: comoNumero(rs.recebimento),
    pacienteId: comoNumero(paciente.id),
    reciboId: comoNumero(rs.recibo_receita_saude),
    // null sem recibo, ou se o embed não veio (RLS): linhaOcupadaPorRecibo trata como presa.
    reciboStatus: rs.Recibo?.status ?? null,
    reciboAmbiente: rs.Recibo?.ambiente ?? null,
    ...contatoDeQuemPaga({ responsavel, paciente, ehProprio }),
  };
}

// opcoes.supabase é um client service-role que ignora RLS — por isso
// ownerId é obrigatório junto dele, pra nunca rodar uma query sem escopo
// de profissional.
async function abrirClient(opcoes, nomeDaFuncao) {
  if (opcoes.supabase && !opcoes.ownerId) {
    throw new Error(
      `${nomeDaFuncao}: ownerId é obrigatório ao passar um client service-role (supabase bypassa RLS).`
    );
  }
  return opcoes.supabase ?? (await createClient());
}

// Consulta dos recebimentos do período; devolve uma consulta nova a cada chamada
// (lerEmPaginas pede uma por página), com ordem estável.
function montarQueryDoPeriodo(supabase, { dataInicio, dataFim }, opcoes) {
  let query = supabase
    .from("RecebimentoSessao")
    .select(SELECT_RECEBIMENTO_SESSAO)
    .gte("Recebimento.data_recebimento", dataInicio)
    .lte("Recebimento.data_recebimento", dataFim)
    .order("id");

  if (opcoes.ownerId) query = query.eq("Sessao.owner", opcoes.ownerId);

  // Geração automática (item 9) nunca deve incluir um pagamento já
  // marcado como gerado (item 10) — a geração manual, ao contrário,
  // continua listando tudo e só avisa o operador na UI.
  if (opcoes.excluirJaGerados) query = query.is("carne_leao_gerado_em", null);
  return query;
}

// Alimenta o arquivo do Carnê-Leão (tela e envio automático). A linha com recibo ativo da Rebots
// (linhaOcupadaPorRecibo) fica fora de elegiveis e de semCpf, para o mesmo pagamento não ser
// declarado por Rebots e por arquivo; vem à parte em comRecibo, para a tela dizer quantas são.
export async function listarPagamentosElegiveis({ dataInicio, dataFim }, opcoes = {}) {
  const supabase = await abrirClient(opcoes, "listarPagamentosElegiveis");

  const data = (
    await lerEmPaginas(() => montarQueryDoPeriodo(supabase, { dataInicio, dataFim }, opcoes))
  ).filter(usaReceitaSaude);
  const resolvidos = normalizarIdsLista(data, ["id"])
    .map(resolverRecebimentoSessao)
    .sort((a, b) => String(a.dataPagamento).localeCompare(String(b.dataPagamento)));

  const comRecibo = resolvidos.filter(linhaOcupadaPorRecibo);
  const livres = resolvidos.filter((p) => !linhaOcupadaPorRecibo(p));

  return {
    elegiveis: livres.filter(elegivel),
    semCpf: livres.filter((p) => !elegivel(p)),
    comRecibo,
  };
}

// Linhas de pagamento do período que usam Receita Saúde (documento "recibo"), para
// agruparEmRecibos (lib/receita-saude/agrupamento.js). Diferente de
// listarPagamentosElegiveis, NÃO descarta quem está sem CPF válido: a validação
// local do recibo é quem recusa, com a razão à mostra, e NÃO tira a linha que já tem
// recibo (a criação de recibos precisa vê-la para nunca criar outro por cima).
// Mesmas opções: opcoes.supabase (service-role) exige opcoes.ownerId.
export async function listarLinhasParaRecibo({ dataInicio, dataFim }, opcoes = {}) {
  const supabase = await abrirClient(opcoes, "listarLinhasParaRecibo");

  const data = (
    await lerEmPaginas(() => montarQueryDoPeriodo(supabase, { dataInicio, dataFim }, opcoes))
  ).filter(usaReceitaSaude);

  return normalizarIdsLista(data, ["id"])
    .map(resolverRecebimentoSessao)
    .sort((a, b) => String(a.dataPagamento).localeCompare(String(b.dataPagamento)));
}

// Pagamentos escolhidos na tela, para montar o arquivo do Carnê-Leão. Descarta, sem aviso, a linha
// que ganhou recibo ativo da Rebots depois de a tela ser aberta (linhaOcupadaPorRecibo).
export async function buscarPagamentosPorIds(ids, { dataInicio, dataFim }) {
  if (ids.length === 0) return [];

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("RecebimentoSessao")
    .select(SELECT_RECEBIMENTO_SESSAO)
    .in("id", ids)
    .gte("Recebimento.data_recebimento", dataInicio)
    .lte("Recebimento.data_recebimento", dataFim);

  if (error) throw new Error(error.message);

  return normalizarIdsLista(data.filter(usaReceitaSaude), ["id"])
    .map(resolverRecebimentoSessao)
    .filter(elegivel)
    .filter((p) => !linhaOcupadaPorRecibo(p));
}

// Marca os pagamentos como "já entraram num TXT do Carnê-Leão" — chamado
// depois que o arquivo (manual ou automático) já foi montado com sucesso.
export async function marcarPagamentosGerados(ids, opcoes = {}) {
  if (ids.length === 0) return;

  const supabase = opcoes.supabase ?? (await createClient());
  const { error } = await supabase
    .from("RecebimentoSessao")
    .update({ carne_leao_gerado_em: new Date().toISOString() })
    .in("id", ids);

  if (error) throw new Error(error.message);
}

export async function desmarcarPagamentoGerado(id) {
  const supabase = await createClient();
  const { error } = await supabase
    .from("RecebimentoSessao")
    .update({ carne_leao_gerado_em: null })
    .eq("id", id);

  if (error) throw new Error(error.message);
}
