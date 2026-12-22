import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { PLANOS } from "@/lib/planos";
import { lerEmPaginas } from "@/lib/ler-em-paginas";
import { normalizarIdsLista } from "@/lib/normalizar-ids";
import { calcularPeriodo, hojeISO, somarDias } from "@/lib/periodo-agenda";
import { listarLinhasParaRecibo } from "@/lib/data/carne-leao";
import { agruparEmRecibos } from "@/lib/receita-saude/agrupamento";
import { consumoDosMeses, dataBrasilia, resumirConsumo } from "@/lib/receita-saude/consumo";
import { cpfComDigitosValidos, montarDescricao, validarRecibo } from "@/lib/receita-saude/validacao";

// Leituras (e a liberação do administrador) do Receita Saúde. Nada daqui devolve segredo: a tabela
// ReceitaSaudeToken, a master key, os tokens e o corpo cru da Rebots nunca são lidos, e os recibos
// saem sem o PDF (pdf_base64), que tem rota própria. O preço do profissional é sempre o
// PRECO_PROCESSAMENTO_CENTAVOS por processamento (resumirConsumo): sem franquia e sem "excedente";
// o pacote do dono com a Rebots não aparece em lugar nenhum.
//
// Toda leitura do profissional filtra por `owner` da sessão: a RLS deixa o administrador ler as
// linhas de todos, e a tela dele não deve misturar as dos outros.

const EMISSORES = "ReceitaSaudeEmissor";
const RECIBOS = "ReciboReceitaSaude";
const PROCESSAMENTOS = "ReceitaSaudeProcessamento";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Só colunas seguras (o emissor não guarda segredo, mas a lista é explícita de propósito).
const COLUNAS_EMISSOR =
  "owner, modo, emissao_automatica, liberado, issuer_code, issuer_versao, emissor_ambiente, cpf_emissor, registro_emissor, occupation_code, aceite_em, aceite_versao, procuracao_declarada_em, duas_etapas_conferida_em, emissor_ativo_em, ativado_em, bloqueio_codigo, bloqueio_mensagem, bloqueio_em, created_at, updated_at";

// Sem pdf_base64 (pesado e sensível) e sem os CPFs de pagador e beneficiário (a lista não os usa).
const COLUNAS_RECIBO =
  "id, recebimento, paciente, pagador_nome, pagador_email, pagador_telefone, valor, data_pagamento, descricao, ambiente, status, chave, erro_codigo, erro_mensagem, erro_reenviavel, ultimo_erro, tentativas_envio, tentativas_cancelamento, emitido_em, cancelado_em, motivo_cancelamento, enviada_email_em, enviada_whatsapp_em, copia_profissional_em, tentativas_entrega, alertada_em, created_at, updated_at";

const LIMITE_PADRAO_RECIBOS = 100;
const LIMITE_MAXIMO_RECIBOS = 500;

async function sessaoAtual() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user ? { supabase, user } : null;
}

// Sessão do administrador (Usuarios.role = 'admin'), ou null. O papel é conferido no banco, pela
// sessão: nunca por um dado vindo do navegador.
async function sessaoAdmin() {
  const sessao = await sessaoAtual();
  if (!sessao) return null;
  const { data } = await sessao.supabase.from("Usuarios").select("role").eq("id_user", sessao.user.id).maybeSingle();
  return data?.role === "admin" ? sessao : null;
}

async function lerEmissorDaSessao({ supabase, user }) {
  const { data, error } = await supabase.from(EMISSORES).select(COLUNAS_EMISSOR).eq("owner", user.id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ?? null;
}

// Linha do emissor do profissional logado, ou null (sem sessão ou sem linha ainda).
export async function buscarEmissor() {
  const sessao = await sessaoAtual();
  if (!sessao) return null;
  return lerEmissorDaSessao(sessao);
}

// Recibos do profissional logado, do mais novo para o mais antigo, sem o PDF.
export async function listarRecibos({ limite = LIMITE_PADRAO_RECIBOS } = {}) {
  const sessao = await sessaoAtual();
  if (!sessao) return [];

  const quantos = Number.isSafeInteger(limite) && limite > 0 ? Math.min(limite, LIMITE_MAXIMO_RECIBOS) : LIMITE_PADRAO_RECIBOS;
  const { data, error } = await sessao.supabase
    .from(RECIBOS)
    .select(COLUNAS_RECIBO)
    .eq("owner", sessao.user.id)
    .order("id", { ascending: false })
    .limit(quantos);
  if (error) throw new Error(error.message);
  return normalizarIdsLista(data, ["id", "recebimento", "paciente"]);
}

// Consumo mensal do profissional logado: um item por mês de Brasília com lançamento de produção,
// mais o mês atual (mesmo zerado), do mais novo para o mais antigo. Os lançamentos são lidos em
// páginas (o PostgREST corta em 1000 linhas sem avisar) e contados por resumirConsumo.
export async function consumoPorMes() {
  const sessao = await sessaoAtual();
  if (!sessao) return [];

  const lancamentos = await lerEmPaginas(() =>
    sessao.supabase
      .from(PROCESSAMENTOS)
      .select("acao, sucesso, ambiente, ocorrido_em")
      .eq("owner", sessao.user.id)
      .order("id"),
  );

  // Só produção entra (consumoDosMeses): o ambiente de teste fica fora da lista e dos totais.
  return consumoDosMeses(lancamentos, hojeISO().slice(0, 7));
}

// Situação dos pagamentos do profissional que ainda não viraram recibo, só no modo Rebots e com o
// emissor já ativado alguma vez (`ativado_em` é o marco de quais pagamentos entram):
//   - pendencias: os que a validação local recusou, com o motivo (CPF inválido, pagador igual ao
//     emissor, prazo vencido...); não chamam a Rebots e não custam processamento;
//   - elegiveis: quantos grupos válidos esperam para virar recibo (sozinhos, com a emissão
//     automática ligada, ou pelo "Emitir todos").
export async function situacaoDosPagamentos() {
  const vazio = { pendencias: [], elegiveis: 0 };
  const sessao = await sessaoAtual();
  if (!sessao) return vazio;

  const emissor = await lerEmissorDaSessao(sessao);
  if (!emissor || emissor.modo !== "rebots" || !emissor.ativado_em) return vazio;
  if (!cpfComDigitosValidos(emissor.cpf_emissor)) {
    return {
      pendencias: [
        {
          recebimentoId: null,
          pacienteId: null,
          pacienteNome: null,
          pagadorNome: null,
          valor: null,
          dataPagamento: null,
          motivo: "CPF do emissor ausente ou inválido",
        },
      ],
      elegiveis: 0,
    };
  }

  const desdeData = dataBrasilia(emissor.ativado_em);
  const hoje = hojeISO();
  const linhas = await listarLinhasParaRecibo(
    { dataInicio: desdeData, dataFim: hoje },
    { supabase: sessao.supabase, ownerId: sessao.user.id },
  );
  const { grupos } = agruparEmRecibos(linhas, { desdeData });
  const nomeDoPaciente = new Map(linhas.map((l) => [`${l.recebimentoId}:${l.pacienteId}`, l.pacienteNome]));

  const pendencias = [];
  let elegiveis = 0;
  for (const grupo of grupos) {
    const validacao = validarRecibo(
      { ...grupo, descricao: montarDescricao(grupo.datasAtendimento) },
      { cpfEmissor: emissor.cpf_emissor, hoje },
    );
    if (validacao.ok) {
      elegiveis += 1;
      continue;
    }
    pendencias.push({
      recebimentoId: grupo.recebimentoId,
      pacienteId: grupo.pacienteId,
      pacienteNome: nomeDoPaciente.get(`${grupo.recebimentoId}:${grupo.pacienteId}`) ?? null,
      pagadorNome: grupo.pagadorNome,
      valor: grupo.valor,
      dataPagamento: grupo.dataPagamento,
      motivo: validacao.motivo,
    });
  }
  return { pendencias, elegiveis };
}

// Só as pendências (o que a validação local recusou), do situacaoDosPagamentos.
export async function listarPendencias() {
  return (await situacaoDosPagamentos()).pendencias;
}

// Tabela do administrador: um item por profissional, no mês `mes` ("YYYY-MM", mês de Brasília; um
// valor inválido vira o mês atual). Entram quem tem plano com Carnê-Leão (para poder liberar), quem
// já tem linha de emissor e quem consumiu no mês. Só para administrador; para os demais, [].
export async function tabelaAdminDoMes(mes) {
  if (!(await sessaoAdmin())) return [];

  const mesPedido = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(mes)) ? String(mes) : hojeISO().slice(0, 7);
  const { inicio, fim } = calcularPeriodo("mes", `${mesPedido}-01`);
  // Margem de um dia para cada lado: o corte exato do mês (Brasília) é de resumirConsumo.
  const de = `${somarDias(inicio, -1)}T00:00:00Z`;
  const ate = `${somarDias(fim, 2)}T00:00:00Z`;

  const admin = createAdminClient();
  const [lancamentos, usuarios, emissores] = await Promise.all([
    lerEmPaginas(() =>
      admin
        .from(PROCESSAMENTOS)
        .select("owner, acao, sucesso, ambiente, ocorrido_em")
        .eq("ambiente", "producao")
        .gte("ocorrido_em", de)
        .lt("ocorrido_em", ate)
        .order("id"),
    ),
    lerEmPaginas(() => admin.from("Usuarios").select("id_user, nome, plano").order("id")),
    lerEmPaginas(() => admin.from(EMISSORES).select("owner, modo, liberado, emissor_ativo_em, emissor_ambiente").order("owner")),
  ]);

  const lancamentosPorDono = new Map();
  for (const l of lancamentos) {
    if (!lancamentosPorDono.has(l.owner)) lancamentosPorDono.set(l.owner, []);
    lancamentosPorDono.get(l.owner).push(l);
  }
  const emissorPorDono = new Map(emissores.map((e) => [e.owner, e]));

  const linhas = [];
  for (const u of usuarios) {
    const emissor = emissorPorDono.get(u.id_user) ?? null;
    const consumo = resumirConsumo(lancamentosPorDono.get(u.id_user) ?? [], mesPedido);
    if (!PLANOS[u.plano]?.temCarneLeao && !emissor && consumo.processamentos === 0) continue;
    linhas.push({
      owner: u.id_user,
      nome: u.nome,
      plano: u.plano,
      modo: emissor?.modo ?? "exportacao",
      liberado: emissor?.liberado === true,
      ...consumo,
    });
  }
  return linhas.sort((a, b) => String(a.nome ?? "").localeCompare(String(b.nome ?? ""), "pt-BR"));
}

// Libera ou bloqueia o recurso para um profissional (só administrador; cria a linha do emissor se
// ainda não houver, sem mexer nas outras colunas de uma linha existente). Devolve { mensagem } ou
// { error }, o formato das ações. Não é uma Server Action: a tela do administrador a chama de dentro
// de uma ação sua.
export async function alterarLiberado(owner, liberado) {
  try {
    if (!(await sessaoAdmin())) return { error: "Não autorizado." };
    if (typeof owner !== "string" || !UUID.test(owner)) return { error: "Profissional inválido." };

    const admin = createAdminClient();
    const { data: alvo, error: erroAlvo } = await admin.from("Usuarios").select("id_user").eq("id_user", owner).maybeSingle();
    if (erroAlvo || !alvo) return { error: "Profissional não encontrado." };

    const ligado = liberado === true;
    const { error } = await admin
      .from(EMISSORES)
      .upsert({ owner, liberado: ligado, updated_at: new Date().toISOString() }, { onConflict: "owner" });
    if (error) {
      console.error(`[receita-saude/liberacao] ${owner}: ${error.message}`);
      return { error: "Não foi possível alterar a liberação. Tente de novo." };
    }

    revalidatePath("/admin/receita-saude");
    revalidatePath("/receita-saude");
    revalidatePath("/configuracoes/receita-saude");
    return { mensagem: ligado ? "Recurso liberado para o profissional." : "Recurso bloqueado para o profissional." };
  } catch (erro) {
    console.error(`[receita-saude/liberacao] ${erro?.message ?? erro}`);
    return { error: "Não foi possível alterar a liberação. Tente de novo." };
  }
}
