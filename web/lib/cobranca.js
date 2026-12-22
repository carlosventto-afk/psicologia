// Logica pura de Cobranca (sem acesso a banco): saldo, elegibilidade, total,
// mapeamento de documento e intervalo do mes. As regras valem tambem no banco
// (funcoes criar_cobranca / receber_cobranca); aqui servem a tela.
// Dinheiro e somado em centavos inteiros pra evitar erro de ponto flutuante.

import { formatarMoeda } from "./formatar-moeda.js";
import { hojeISO } from "./periodo-agenda.js";

export const paraCentavos = (v) => Math.round(Number(v ?? 0) * 100) || 0;

function saldoEmCentavos(sessao) {
  const aplicado = (sessao?.RecebimentoSessao ?? []).reduce(
    (soma, r) => soma + paraCentavos(r.valor_aplicado),
    0
  );
  return Math.max(0, paraCentavos(sessao?.valor) - aplicado);
}

export function saldoSessao(sessao) {
  return saldoEmCentavos(sessao) / 100;
}

export function sessaoElegivel(sessao) {
  if (String(sessao?.status ?? "").toLowerCase() === "cancelada") return false;
  if (sessao?.emCobrancaAtiva) return false;
  return saldoEmCentavos(sessao) > 0;
}

export function totalCobranca(sessoes) {
  return (sessoes ?? []).reduce((soma, s) => soma + saldoEmCentavos(s), 0) / 100;
}

// Valores reais da coluna Paciente.documento: 'recibo', 'nota_fiscal' ou null.
// Tambem aceita os rotulos da tela ("Receita Saúde", "Nota Fiscal", "Nenhum").
export function tipoDocumentoDoPaciente(documento) {
  const d = String(documento ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  if (d === "recibo" || d === "receita saude") return "recibo";
  if (d === "nota_fiscal" || d === "nota fiscal") return "nota_fiscal";
  return "nenhum";
}

// mes de 1 a 12; fim exclusivo (primeiro dia do mes seguinte).
export function intervaloDoMes(anoEntrada, mesEntrada) {
  const ano = Number(anoEntrada);
  const mes = Number(mesEntrada);
  const fmt = (a, m) => `${String(a).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`;
  const inicio = fmt(ano, mes);
  const fim = mes === 12 ? fmt(ano + 1, 1) : fmt(ano, mes + 1);
  return { inicio, fim };
}

// Agrupa sessoes (ja trazidas com Paciente e RecebimentoSessao) por paciente,
// mantendo so as elegiveis. Ordena por nome do paciente.
export function agruparPendenciasPorPaciente(sessoes) {
  const porPaciente = new Map();
  for (const s of sessoes ?? []) {
    if (!sessaoElegivel(s) || !s.paciente) continue;
    let grupo = porPaciente.get(s.paciente.id);
    if (!grupo) {
      grupo = { paciente: s.paciente, sessoes: [] };
      porPaciente.set(s.paciente.id, grupo);
    }
    grupo.sessoes.push(s);
  }
  return [...porPaciente.values()]
    .map(({ paciente, sessoes: lista }) => ({
      paciente,
      qtdSessoes: lista.length,
      total: totalCobranca(lista),
      tipoDocumentoPadrao: tipoDocumentoDoPaciente(paciente.documento),
      emissaoPorPadrao: paciente.nota_por_sessao === true ? "sessao" : "cobranca",
      sessaoIds: lista.map((s) => s.id),
      sessoes: lista.map((s) => ({
        id: s.id,
        data: s.data,
        horario: s.horario,
        status: s.status ?? "Marcada",
        realizada: sessaoRealizada(s),
        saldo: saldoSessao(s),
      })),
    }))
    .sort((a, b) => String(a.paciente.nome).localeCompare(String(b.paciente.nome), "pt-BR"));
}

// Documento e emissao da cobranca: os do pagador quando ele tambem e paciente;
// senao, os informados em `padrao`. { tipoDocumento, emissaoPor }.
export function documentoDaCobranca(pagador, padrao) {
  if (pagador?.paciente_vinculado == null || pagador.documento === undefined) return padrao;
  return {
    tipoDocumento: tipoDocumentoDoPaciente(pagador.documento),
    emissaoPor: pagador.nota_por_sessao === true ? "sessao" : "cobranca",
  };
}

// Documento que vale para um valor recebido: o da cobranca, se veio de uma;
// recebimento avulso segue o cadastro do paciente.
export function documentoDoRecebimento({ cobranca, documentoPaciente }) {
  return cobranca ? tipoDocumentoDoPaciente(cobranca.tipo_documento) : tipoDocumentoDoPaciente(documentoPaciente);
}

// Uma cobranca do "gerar todas": todas as sessoes pendentes dos grupos, pagas
// pelo mesmo responsavel.
function montarCobrancaDoPlano(pagador, grupos) {
  const sessoes = grupos.flatMap((g) => g.sessoes.map((s) => ({ ...s, paciente: g.paciente.id })));
  const principalId = pacientePrincipal(sessoes, pagador.paciente_vinculado);
  const principal = grupos.find((g) => Number(g.paciente.id) === principalId) ?? grupos[0];
  const sessaoIds = sessoes.map((s) => s.id);
  return {
    responsavelId: Number(pagador.id),
    principalId: Number(principal.paciente.id),
    pacientes: grupos.map((g) => ({ id: g.paciente.id, nome: g.paciente.nome })),
    sessaoIds,
    total: totalSelecionado(sessoes, sessaoIds),
    ...documentoDaCobranca(pagador, {
      tipoDocumento: principal.tipoDocumentoPadrao,
      emissaoPor: principal.emissaoPorPadrao,
    }),
  };
}

// O que o botao "gerar todas" vai criar a partir das pendencias do mes: uma
// cobranca por paciente, com todas as sessoes pendentes. Quando quem paga tambem e
// paciente, ele e os dependentes vao numa cobranca so, a menos que o responsavel
// esteja em `separados`. Fica de fora quem nao tem responsavel, ou tem varios sem
// principal nem escolha. escolhas: { [pacienteId]: responsavelId }.
// hoje: "YYYY-MM-DD"; sessoes depois disso ainda nao aconteceram.
export function planoDeCobrancasDoMes(grupos, hoje, { escolhas = {}, separados = [] } = {}) {
  const deFora = [];
  const comEscolha = [];
  const porPagador = new Map();
  for (const g of grupos ?? []) {
    const { id, nome } = g.paciente;
    const lista = g.responsaveis ?? [];
    const escolhido = escolherResponsavel(lista, escolhas[id]);
    if (lista.length > 1) comEscolha.push({ id, nome, responsaveis: lista, responsavelId: escolhido.id ?? null });
    if (escolhido.error) {
      deFora.push({
        id,
        nome,
        motivo: lista.length === 0 ? "sem responsável financeiro" : "mais de um responsável financeiro",
      });
      continue;
    }
    const pagador = lista.find((r) => Number(r.id) === escolhido.id);
    const atual = porPagador.get(escolhido.id) ?? { pagador, grupos: [] };
    atual.grupos.push(g);
    porPagador.set(escolhido.id, atual);
  }

  const fora = new Set(separados.map(Number));
  const cobrancas = [];
  const conjuntas = [];
  for (const [responsavelId, { pagador, grupos: membros }] of porPagador) {
    const podeJuntar = membros.length > 1 && pagador.paciente_vinculado != null;
    const separada = fora.has(responsavelId);
    if (podeJuntar) {
      conjuntas.push({ responsavelId, pagador: pagador.nome, nomes: membros.map((g) => g.paciente.nome), separada });
    }
    if (podeJuntar && !separada) cobrancas.push(montarCobrancaDoPlano(pagador, membros));
    else cobrancas.push(...membros.map((g) => montarCobrancaDoPlano(pagador, [g])));
  }

  const sessoes = [...porPagador.values()].flatMap((p) => p.grupos).flatMap((g) => g.sessoes);
  return {
    cobrancas,
    conjuntas,
    comEscolha,
    deFora,
    qtdSessoes: sessoes.length,
    total: totalSelecionado(sessoes, sessoes.map((s) => s.id)),
    qtdFuturas: sessoes.filter((s) => s.data > hoje).length,
  };
}

export const listarNomes = (nomes) =>
  nomes.length > 1 ? `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}` : (nomes[0] ?? "");

// Nomes dos pacientes da cobranca: o principal primeiro, depois os demais com
// sessao ativa (cobranca conjunta). Cancelada usa os vinculos historicos.
export function nomesDosPacientes(principal, vinculos) {
  const todos = vinculos ?? [];
  const ativos = todos.filter((v) => v.ativa);
  const nomes = (ativos.length > 0 ? ativos : todos).map((v) => v.Sessao?.Paciente?.nome).filter(Boolean);
  return [...new Set([principal, ...nomes].filter(Boolean))];
}

export const porDataEHorario = (a, b) =>
  (a.data ?? "") + (a.horario ?? "") < (b.data ?? "") + (b.horario ?? "") ? -1 : 1;

const diaMesAno = (iso) => String(iso ?? "").slice(0, 10).split("-").reverse().join("/");

// Mensagem para o psicologo colar no WhatsApp de quem paga: cada atendimento com
// data e valor, e o total. Os asteriscos sao o negrito do WhatsApp. Nomeia o
// paciente quando quem paga e outra pessoa ou a cobranca junta varios. A chave PIX,
// se houver, vai em linha propria para ser facil de selecionar.
export function textoDeCobranca(cobranca, { chavePix } = {}) {
  const chave = String(chavePix ?? "").trim();
  const nomes = cobranca.nomes_pacientes ?? [];
  const conjunta = nomes.length > 1;
  const vinculado = cobranca.ResponsavelFinanceiro?.paciente_vinculado;
  const pagaOProprio = !conjunta && vinculado != null && Number(vinculado) === Number(cobranca.paciente?.id);
  const deQuem = pagaOProprio || nomes.length === 0 ? "" : ` de ${listarNomes(nomes)}`;

  return [
    "Olá! Tudo bem?",
    "",
    `Seguem os atendimentos${deQuem} para pagamento:`,
    "",
    ...(cobranca.sessoes ?? []).map((s) =>
      ["• " + diaMesAno(s.data), conjunta ? s.pacienteNome : null, formatarMoeda(s.valor)].filter(Boolean).join(" - "),
    ),
    "",
    `*Total: ${formatarMoeda(cobranca.valor_total)}*`,
    "",
    ...(chave ? ["Chave PIX:", chave, ""] : []),
    "Qualquer dúvida, estou à disposição.",
  ].join("\n");
}

// Um unico responsavel vinculado e usado automaticamente. Com varios vale o
// escolhido e, sem escolha, o principal guardado no cadastro. Escolha que nao e
// responsavel do paciente e recusada: nunca cai no principal em silencio.
export function escolherResponsavel(responsaveis, escolhidoId) {
  const lista = responsaveis ?? [];
  if (lista.length === 0) {
    return { error: "Cadastre um responsável financeiro para este paciente antes de criar a cobrança." };
  }
  if (lista.length === 1) return { id: Number(lista[0].id) };
  const escolhido = escolhidoId
    ? lista.find((r) => Number(r.id) === Number(escolhidoId))
    : lista.find((r) => r.principal === true);
  if (!escolhido) return { error: "Selecione o responsável financeiro da cobrança." };
  return { id: Number(escolhido.id) };
}

// Pacientes que dividem o mesmo responsavel financeiro (so grupos com 2+).
// itens: [{ pacienteId, responsavelId }]; itens sem responsavel sao ignorados.
// Devolve [{ responsavelId, pacienteIds }] na ordem em que o responsavel aparece.
export function gruposPorResponsavel(itens) {
  const porResp = new Map();
  for (const { pacienteId, responsavelId } of itens ?? []) {
    if (!responsavelId) continue;
    const chave = Number(responsavelId);
    const ids = porResp.get(chave) ?? [];
    if (!ids.includes(Number(pacienteId))) ids.push(Number(pacienteId));
    porResp.set(chave, ids);
  }
  return [...porResp]
    .filter(([, ids]) => ids.length >= 2)
    .map(([responsavelId, pacienteIds]) => ({ responsavelId, pacienteIds }));
}

// Paciente "principal" de uma cobranca conjunta: quem paga, se tambem e paciente e
// tem sessao nela; senao, o da sessao mais antiga (data e horario; empate pelo menor
// id da sessao). sessoes: [{ id, data, horario, paciente }].
export function pacientePrincipal(sessoes, pacienteDoPagador = null) {
  if (pacienteDoPagador != null && (sessoes ?? []).some((s) => Number(s.paciente) === Number(pacienteDoPagador))) {
    return Number(pacienteDoPagador);
  }
  const chave = (s) => `${s.data ?? ""}T${s.horario ?? ""}`;
  const ordenadas = [...(sessoes ?? [])].sort((a, b) =>
    chave(a) === chave(b) ? Number(a.id) - Number(b.id) : chave(a) < chave(b) ? -1 : 1
  );
  return ordenadas.length > 0 ? Number(ordenadas[0].paciente) : null;
}

const PREFIXO_ERRO = "COBRANCA: ";

const capitalizar = (t) => t.charAt(0).toUpperCase() + t.slice(1);

// Traduz o erro do Supabase/Postgres em mensagem para o usuario.
export function mensagemErroCobranca(erro) {
  const msg = String(erro?.message ?? "");
  if (msg.startsWith(PREFIXO_ERRO)) return capitalizar(msg.slice(PREFIXO_ERRO.length));
  if (erro?.code === "23505") return "Algumas dessas sessões já foram incluídas em outra cobrança.";
  return "Não foi possível concluir a operação. Tente novamente.";
}

// Texto do bloqueio sem o prefixo "COBRANCA: " quando o erro vem dos triggers
// de cobranca; null quando e outro tipo de erro.
export function textoBloqueioCobranca(erro) {
  const msg = String(erro?.message ?? "");
  return msg.startsWith(PREFIXO_ERRO) ? capitalizar(msg.slice(PREFIXO_ERRO.length)) : null;
}

// Texto do bloqueio sem o prefixo "NOTA: " quando o erro vem do gatilho de nota
// fiscal; null quando e outro tipo de erro.
export function textoBloqueioNota(erro) {
  const msg = String(erro?.message ?? "");
  return msg.startsWith("NOTA: ") ? capitalizar(msg.slice("NOTA: ".length)) : null;
}

// Mensagem de bloqueio de cobranca se houver; senao o texto generico informado.
export function mensagemBloqueioOu(erro, generica) {
  return textoBloqueioCobranca(erro) ?? generica;
}

// Primeira cobranca aberta entre linhas de CobrancaSessao
// ({ ativa, Cobranca: { id, situacao } }); so vinculos ativos em cobranca
// aberta contam. Devolve o id da cobranca ou null.
export function primeiraCobrancaAberta(vinculos) {
  for (const v of vinculos ?? []) {
    const cobranca = Array.isArray(v?.Cobranca) ? v.Cobranca[0] : v?.Cobranca;
    if (v?.ativa && cobranca?.situacao === "aberta") return cobranca.id;
  }
  return null;
}

export function mensagemSessaoEmCobranca(cobrancaId) {
  return `A sessão está na cobrança #${cobrancaId} (aberta). Receba pela cobrança.`;
}

// Sessao conta como realizada pelo status ou pela flag Realizado.
export function sessaoRealizada(sessao) {
  return String(sessao?.status ?? "").toLowerCase() === "realizada" || sessao?.Realizado === true;
}

// Ids das sessoes marcadas por padrao: so as realizadas.
export function sessoesMarcadasPorPadrao(sessoes) {
  return (sessoes ?? []).filter((s) => s.realizada).map((s) => s.id);
}

// Total (display) das sessoes marcadas; o servidor recalcula. sessoes tem { id, saldo }.
export function totalSelecionado(sessoes, idsMarcados) {
  const marcados = new Set(idsMarcados ?? []);
  const centavos = (sessoes ?? [])
    .filter((s) => marcados.has(s.id))
    .reduce((soma, s) => soma + paraCentavos(s.saldo), 0);
  return centavos / 100;
}

// Pacientes que entram no envio: marcados e com ao menos uma sessao marcada.
export function pacientesParaEnviar(pacientesMarcados, sessoesMarcadasPorPaciente) {
  return (pacientesMarcados ?? []).filter((id) => (sessoesMarcadasPorPaciente?.[id] ?? []).length > 0);
}

const MESES_ROTULO = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
];

export function mesAnterior(agora = new Date()) {
  // Mes corrente em Brasilia (o servidor pode rodar em UTC).
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(agora);
  const ano = Number(partes.find((p) => p.type === "year").value);
  const mes = Number(partes.find((p) => p.type === "month").value);
  return mes === 1 ? { ano: ano - 1, mes: 12 } : { ano, mes: mes - 1 };
}

// Valida o parametro ?mes=YYYY-MM estritamente; invalido cai no mes anterior.
export function mesDoParametro(param, hoje = new Date()) {
  const m = typeof param === "string" ? /^(\d{4})-(\d{2})$/.exec(param) : null;
  if (m) {
    const ano = Number(m[1]);
    const mes = Number(m[2]);
    if (ano >= 2000 && ano <= 2100 && mes >= 1 && mes <= 12) return { ano, mes };
  }
  return mesAnterior(hoje);
}

export function valorMes({ ano, mes }) {
  return `${String(ano).padStart(4, "0")}-${String(mes).padStart(2, "0")}`;
}

export function rotuloMes({ ano, mes }) {
  return `${MESES_ROTULO[mes - 1]}/${ano}`;
}

// Data de hoje (YYYY-MM-DD) em Brasilia.
export const hojeSaoPaulo = hojeISO;

// Valida estritamente "YYYY-MM" (ano 2000-2100, mes 01-12); senao null.
export function mesFiltroValido(param) {
  const m = typeof param === "string" ? /^(\d{4})-(\d{2})$/.exec(param) : null;
  if (!m) return null;
  const ano = Number(m[1]);
  const mes = Number(m[2]);
  return ano >= 2000 && ano <= 2100 && mes >= 1 && mes <= 12 ? param : null;
}

// Filtro de periodo da lista: bate com o mes "YYYY-MM" quando periodo_referencia
// esta no mes OU, sendo nulo, alguma sessao da cobranca cai no mes.
// `datas` = datas (YYYY-MM-DD) das sessoes vinculadas; usa so o prefixo do mes.
export function cobrancaNoMes(cobranca, mes, datas) {
  if (cobranca?.periodo_referencia) return String(cobranca.periodo_referencia).slice(0, 7) === mes;
  return (datas ?? []).some((d) => String(d ?? "").slice(0, 7) === mes);
}

// Competencia lembrada: o mes escolhido uma vez fica num cookie e as telas de
// cobranca e sessoes abrem nele. Sem cookie, vale "todos os meses" (null).
export const COOKIE_COMPETENCIA = "mes_trabalho";

// Qual mes vale: ?mes=YYYY-MM da URL > cookie > todos. "todos" na URL forca todos.
// Valor que nao for "YYYY-MM" valido (inclusive lista, quando ?mes= se repete) e
// ignorado.
export function mesEfetivo({ param, cookie } = {}) {
  if (param === "todos") return null;
  return mesFiltroValido(param) ?? mesFiltroValido(cookie);
}

// Sessao no mes "YYYY-MM" pela data da sessao (so o prefixo, sem fuso). Mes nulo
// = todos os meses.
export function sessaoNoMes(sessao, mes) {
  if (!mes) return true;
  return String(sessao?.data ?? "").slice(0, 7) === mes;
}

// Mesmo formato de intervaloDoMes (fim exclusivo), a partir de "YYYY-MM".
export function intervaloDaCompetencia(mes) {
  const [ano, numero] = String(mes).split("-").map(Number);
  return intervaloDoMes(ano, numero);
}

export function rotuloCompetencia(mes) {
  const [ano, numero] = String(mes).split("-").map(Number);
  return `${MESES_ROTULO[numero - 1]}/${ano}`;
}

// "5 sessões em Dezembro/2026 (38 no total)"; sem `total`, sem o parêntese.
export function resumoCompetencia({ mes, qtd, total, substantivo }) {
  const [singular, plural] = substantivo;
  const base = `${qtd} ${qtd === 1 ? singular : plural} em ${rotuloCompetencia(mes)}`;
  return total === undefined ? base : `${base} (${total} no total)`;
}
