import { createClient } from "@/lib/supabase/server";
import { normalizarIds, normalizarIdsLista } from "@/lib/normalizar-ids";
import { sessaoDocumentada } from "@/lib/nota-fiscal";
import {
  sessaoElegivel,
  agruparPendenciasPorPaciente,
  cobrancaNoMes,
  nomesDosPacientes,
  porDataEHorario,
} from "@/lib/cobranca";
import { CAMPOS_DO_RELATORIO, montarCobrancaDoRelatorio } from "@/lib/relatorio-cobrancas";
import { CAMPOS_DO_ENVIO, montarCobrancaParaEnvio } from "@/lib/cobranca-envio";

const CAMPOS_SESSAO =
  "id, data, horario, valor, status, Realizado, RecebimentoSessao(valor_aplicado), CobrancaSessao(ativa)";

// Acrescenta o vinculo ativo (sessao ja em outra cobranca) ao formato que
// sessaoElegivel espera, e normaliza o id.
function prepararSessao(s) {
  const base = normalizarIds(s, ["id"]);
  return {
    ...base,
    valor: Number(s.valor),
    emCobrancaAtiva: (s.CobrancaSessao ?? []).some((c) => c.ativa),
  };
}

function aplicarIntervalo(query, intervalo) {
  if (intervalo?.inicio) query = query.gte("data", intervalo.inicio);
  if (intervalo?.fim) query = query.lt("data", intervalo.fim);
  return query;
}

// Menor e maior data das sessoes vinculadas (historicas, se cancelada).
function intervaloDeDatas(vinculos) {
  const todos = vinculos ?? [];
  const ativos = todos.filter((v) => v.ativa);
  const datas = (ativos.length > 0 ? ativos : todos).map((v) => v.Sessao?.data).filter(Boolean).sort();
  return { data_inicio: datas[0] ?? null, data_fim: datas[datas.length - 1] ?? null };
}

// periodo: "YYYY-MM" (periodo_referencia, ou datas das sessoes se for nulo).
export async function listarCobrancas({ situacao, pacienteId, periodo } = {}) {
  const supabase = await createClient();
  let query = supabase
    .from("Cobranca")
    .select(
      "id, created_at, paciente, valor_total, tipo_documento, situacao, periodo_referencia, recebida_em, responsavel_financeiro, Paciente(id, nome, apelido), CobrancaSessao(ativa, Sessao(data, paciente, Paciente(nome)))"
    )
    .order("created_at", { ascending: false });

  if (situacao) query = query.eq("situacao", situacao);
  if (pacienteId) {
    // Cobranca conjunta aparece para todos os pacientes que tem sessao nela.
    const { data: vinculos, error: erroVinculos } = await supabase
      .from("CobrancaSessao")
      .select("cobranca, Sessao!inner(paciente)")
      .eq("Sessao.paciente", pacienteId);
    if (erroVinculos) throw new Error(erroVinculos.message);
    const ids = [...new Set((vinculos ?? []).map((v) => Number(v.cobranca)))];
    query = ids.length > 0 ? query.or(`paciente.eq.${pacienteId},id.in.(${ids.join(",")})`) : query.eq("paciente", pacienteId);
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  const lista = periodo
    ? data.filter((c) =>
        cobrancaNoMes(c, periodo, (c.CobrancaSessao ?? []).map((v) => v.Sessao?.data).filter(Boolean))
      )
    : data;

  return normalizarIdsLista(lista, ["id", "paciente", "responsavel_financeiro"]).map((c) => ({
    ...c,
    valor_total: Number(c.valor_total),
    qtd_sessoes: (c.CobrancaSessao ?? []).filter((v) => v.ativa).length,
    nomes_pacientes: nomesDosPacientes(c.Paciente?.nome, c.CobrancaSessao),
    ...intervaloDeDatas(c.CobrancaSessao),
  }));
}

const CAMPOS_NOTA =
  "id, status, cobranca, recebimento_sessao, chave_acesso, ultimo_erro, erros, xml_dps, numero, serie, enviada_email_em, enviada_whatsapp_em, tentativas, created_at";

// Notas da cobranca: a nota da propria cobranca e, no modo por sessao, as notas
// dos RecebimentoSessao do recebimento. Erro de leitura nao derruba a pagina.
async function buscarNotasDaCobranca(supabase, { id, emissaoPor, recebimentoId }) {
  const sessaoDoRateio = new Map();
  const consultas = [supabase.from("NotaFiscal").select(CAMPOS_NOTA).eq("cobranca", id)];
  if (recebimentoId) {
    const { data: rateios } = await supabase
      .from("RecebimentoSessao")
      .select("id, sessao")
      .eq("recebimento", recebimentoId);
    for (const r of rateios ?? []) sessaoDoRateio.set(Number(r.id), Number(r.sessao));
    const ids = [...sessaoDoRateio.keys()];
    if (emissaoPor === "sessao" && ids.length > 0) {
      consultas.push(supabase.from("NotaFiscal").select(CAMPOS_NOTA).in("recebimento_sessao", ids));
    }
  }
  const resultados = await Promise.all(consultas);
  const notas = resultados
    .flatMap((r) => (r.error ? [] : (r.data ?? [])))
    .map((n) => {
      const nota = normalizarIds(n, ["id", "numero", "tentativas", "cobranca", "recebimento_sessao"]);
      return { ...nota, sessao: sessaoDoRateio.get(nota.recebimento_sessao) ?? null };
    })
    .sort((a, b) => a.id - b.id);
  return { notas, sessaoDoRateio };
}

export async function buscarCobranca(id) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("Cobranca")
    .select(
      "id, owner, created_at, paciente, valor_total, tipo_documento, situacao, periodo_referencia, recebida_em, responsavel_financeiro, emissao_por, nota_pendencia, Paciente(id, nome, apelido, documento, email, telefone, consultorio), ResponsavelFinanceiro:responsavel_financeiro(id, nome, email, telefone, paciente_vinculado), Recebimento:recebimento(id, data_recebimento, valor_total, forma_pagamento, conta), CobrancaSessao(id, ativa, valor, Sessao(id, data, horario, Paciente(nome)))"
    )
    .eq("id", id)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) return null;

  const { CobrancaSessao: vinculos, Paciente: paciente, Recebimento: recebimento, ...resto } = data;
  const base = normalizarIds(resto, ["id", "paciente", "responsavel_financeiro"]);

  // Cobranca cancelada tem todos os vinculos inativos: mostra os historicos.
  const usar = base.situacao === "cancelada" ? (vinculos ?? []) : (vinculos ?? []).filter((v) => v.ativa);

  const { notas, sessaoDoRateio } = await buscarNotasDaCobranca(supabase, {
    id: base.id,
    emissaoPor: base.emissao_por,
    recebimentoId: recebimento ? Number(recebimento.id) : null,
  });

  // Chave PIX de quem e dono da cobranca, para o texto que vai ao paciente. Sem
  // ela (ou se a leitura falhar) o texto sai sem a chave. Nome e e-mail do dono e o
  // e-mail de atendimento do consultorio do paciente servem ao envio por e-mail: a
  // resposta do paciente vai para o consultorio e, sem ele, para a conta.
  let chavePix = null;
  let profissional = null;
  if (base.situacao === "aberta") {
    const { data: dono } = await supabase
      .from("Usuarios")
      .select("chave_pix, nome, email")
      .eq("id_user", base.owner)
      .maybeSingle();
    chavePix = dono?.chave_pix ?? null;
    let emailDoConsultorio = null;
    if (paciente?.consultorio) {
      const { data: consultorio } = await supabase
        .from("Consultorio")
        .select("email_atendimento")
        .eq("id", paciente.consultorio)
        .maybeSingle();
      emailDoConsultorio = consultorio?.email_atendimento ?? null;
    }
    const emailResposta = [emailDoConsultorio, dono?.email].map((v) => String(v ?? "").trim()).find(Boolean) ?? null;
    profissional = { nome: dono?.nome ?? "", emailResposta };
  }

  return {
    ...base,
    chavePix,
    profissional,
    notas,
    valor_total: Number(base.valor_total),
    paciente: normalizarIds(paciente, ["id"]),
    nomes_pacientes: nomesDosPacientes(paciente?.nome, usar),
    sessoes: usar
      .map((v) => ({
        id: Number(v.Sessao.id),
        data: v.Sessao.data,
        horario: v.Sessao.horario,
        pacienteNome: v.Sessao.Paciente?.nome ?? null,
        valor: Number(v.valor),
        // Mesma regra da aba Sessoes do paciente (sessaoDocumentada): cobranca sem
        // recebimento (reaberta) nao documenta nada, mesmo com nota antiga.
        documentada: sessaoDocumentada({
          vinculos: [
            {
              ativa: true,
              Cobranca: {
                recebimento: recebimento?.id ?? null,
                NotaFiscal: notas.filter((n) => n.cobranca != null),
              },
            },
          ],
          rateios: [...sessaoDoRateio]
            .filter(([, sessao]) => sessao === Number(v.Sessao.id))
            .map(([rateioId]) => ({
              recebimento: recebimento?.id ?? null,
              NotaFiscal: notas.filter((n) => n.recebimento_sessao === rateioId),
            })),
        }),
      }))
      .sort(porDataEHorario),
    recebimento: recebimento ? normalizarIds(recebimento, ["id", "conta"]) : null,
  };
}

// Cobrancas em aberto, com os campos pedidos e os filtros de paciente e mes da lista
// de cobrancas. Le em paginas: o Supabase corta em 1000 linhas, e o total do
// relatorio e a lista de envio nao podem sair menores.
async function lerCobrancasAbertas(supabase, campos, { pacienteId, periodo }) {
  const POR_PAGINA = 1000;
  const data = [];
  for (let de = 0; ; de += POR_PAGINA) {
    const { data: pagina, error } = await supabase
      .from("Cobranca")
      .select(campos)
      .eq("situacao", "aberta")
      .order("id")
      .range(de, de + POR_PAGINA - 1);
    if (error) throw new Error(error.message);
    data.push(...pagina);
    if (pagina.length < POR_PAGINA) break;
  }

  return data.filter((c) => {
    const vinculos = c.CobrancaSessao ?? [];
    const doPaciente =
      !pacienteId || Number(c.paciente) === pacienteId || vinculos.some((v) => Number(v.Sessao?.paciente) === pacienteId);
    return doPaciente && (!periodo || cobrancaNoMes(c, periodo, vinculos.map((v) => v.Sessao?.data).filter(Boolean)));
  });
}

// Chave PIX de quem e dono de cada cobranca, como na tela da cobranca.
async function chavesPixDosDonos(supabase, linhas) {
  const chaves = new Map();
  const donos = [...new Set(linhas.map((c) => c.owner))];
  if (donos.length > 0) {
    const { data: usuarios } = await supabase.from("Usuarios").select("id_user, chave_pix").in("id_user", donos);
    for (const u of usuarios ?? []) chaves.set(u.id_user, u.chave_pix);
  }
  return chaves;
}

// Cobrancas em aberto com o que a mensagem ao paciente precisa.
export async function listarCobrancasParaRelatorio({ pacienteId, periodo } = {}) {
  const supabase = await createClient();
  const linhas = await lerCobrancasAbertas(supabase, CAMPOS_DO_RELATORIO, { pacienteId, periodo });
  const chaves = await chavesPixDosDonos(supabase, linhas);
  return linhas.map((c) => montarCobrancaDoRelatorio(c, chaves.get(c.owner) ?? null));
}

// As mesmas cobrancas, com contatos e envios ja feitos, para a tela de envio.
export async function listarCobrancasParaEnvio({ pacienteId, periodo } = {}) {
  const supabase = await createClient();
  const linhas = await lerCobrancasAbertas(supabase, CAMPOS_DO_ENVIO, { pacienteId, periodo });
  const chaves = await chavesPixDosDonos(supabase, linhas);
  return linhas.map((c) => montarCobrancaParaEnvio(c, chaves.get(c.owner) ?? null));
}

// Envios ja feitos da cobranca, do mais recente para o mais antigo.
export async function listarEnviosDaCobranca(cobrancaId) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("CobrancaEnvio")
    .select("id, created_at, destinatario, situacao, erro")
    .eq("cobranca", cobrancaId)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function listarSessoesElegiveis(pacienteId, intervalo) {
  const supabase = await createClient();
  let query = supabase
    .from("Sessao")
    .select(CAMPOS_SESSAO)
    .eq("paciente", pacienteId)
    .order("data")
    .order("horario");
  query = aplicarIntervalo(query, intervalo);

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  return data.map(prepararSessao).filter(sessaoElegivel);
}

export async function listarPacientesComPendencias(intervalo) {
  const supabase = await createClient();

  // Em paginas: o Supabase devolve no maximo 1000 linhas, e "gerar todas" nao
  // pode deixar sessao de fora sem avisar.
  const POR_PAGINA = 1000;
  const data = [];
  for (let de = 0; ; de += POR_PAGINA) {
    let query = supabase
      .from("Sessao")
      .select(`${CAMPOS_SESSAO}, Paciente!inner(id, nome, apelido, documento, ativo, nota_por_sessao)`)
      .order("data")
      .order("horario")
      .order("id")
      .range(de, de + POR_PAGINA - 1);
    query = aplicarIntervalo(query, intervalo);

    const { data: pagina, error } = await query;
    if (error) throw new Error(error.message);
    data.push(...pagina);
    if (pagina.length < POR_PAGINA) break;
  }

  const sessoes = data.map((s) => ({
    ...prepararSessao(s),
    paciente: normalizarIds(s.Paciente, ["id"]),
  }));

  const grupos = agruparPendenciasPorPaciente(sessoes);
  if (grupos.length === 0) return grupos;

  // Responsaveis financeiros vinculados (campo extra `responsaveis`; o resto do
  // formato e o mesmo de antes).
  const ids = grupos.map((g) => g.paciente.id);
  const { data: vinculos, error: erroResp } = await supabase
    .from("PacienteResponsavelFinanceiro")
    .select("paciente, ResponsavelFinanceiro!inner(id, nome, paciente_vinculado)")
    .in("paciente", ids);
  if (erroResp) throw new Error(erroResp.message);

  const porPaciente = new Map();
  for (const v of vinculos ?? []) {
    const pid = Number(v.paciente);
    const lista = porPaciente.get(pid) ?? [];
    lista.push({
      id: Number(v.ResponsavelFinanceiro.id),
      nome: v.ResponsavelFinanceiro.nome,
      eh_proprio: Number(v.ResponsavelFinanceiro.paciente_vinculado) === pid,
    });
    porPaciente.set(pid, lista);
  }
  return grupos.map((g) => ({ ...g, responsaveis: porPaciente.get(Number(g.paciente.id)) ?? [] }));
}
