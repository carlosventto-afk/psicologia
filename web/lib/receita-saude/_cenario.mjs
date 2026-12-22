// Cenário em memória para os testes de processar.js e varredura.js (helper, não é teste).
// Monta as tabelas que a criação, o envio, a entrega e os alertas tocam, em cima do fake do
// Supabase, com dados fictícios (o repositório é público).

import { criarFakeSupabase } from "./_fake-supabase.mjs";

export const OWNER = "11111111-1111-4111-8111-111111111111";
export const OUTRO_OWNER = "22222222-2222-4222-8222-222222222222";
export const ADMIN_ID = "99999999-9999-4999-8999-999999999999";
export const CPF_EMISSOR = "52998224725";
export const CPF_PAGADOR = "11144477735";
export const CPF_PACIENTE = "12345678909";
export const HOJE = "2026-12-21";
export const AGORA = new Date("2026-12-21T15:00:00.000Z");
export const ATIVADO_EM = "2026-12-01T12:00:00.000Z";
export const PDF = "UERGLWZpY3RpY2lv";

export const horasAntes = (horas, base = AGORA) => new Date(base.getTime() - horas * 60 * 60 * 1000).toISOString();

// Linha de pagamento (formato de resolverRecebimentoSessao).
export function linha(extra = {}) {
  return {
    pagamentoId: 1,
    valor: 100,
    dataPagamento: "2026-12-10",
    dataAtendimento: "2026-12-05",
    pacienteNome: "Paciente Teste",
    pagadorNome: "Pagador Teste",
    cpfPagador: CPF_PAGADOR,
    cpfBeneficiario: CPF_PACIENTE,
    jaGerado: null,
    recebimentoId: 10,
    pacienteId: 20,
    reciboId: null,
    pagadorEmail: "pagador@example.com",
    pagadorTelefone: "11999990000",
    ...extra,
  };
}

// Linha da tabela ReciboReceitaSaude. Por padrão, um recibo em fila.
export function reciboBase(extra = {}) {
  return {
    id: 1,
    owner: OWNER,
    recebimento: 10,
    paciente: 20,
    cpf_pagador: CPF_PAGADOR,
    cpf_beneficiario: CPF_PACIENTE,
    pagador_nome: "Pagador Teste",
    pagador_email: "pagador@example.com",
    pagador_telefone: "11999990000",
    valor: 100,
    data_pagamento: "2026-12-10",
    descricao: "Atendimento psicologico",
    ambiente: "sandbox",
    status: "fila",
    pdf_base64: null,
    erro_codigo: null,
    erro_mensagem: null,
    erro_reenviavel: false,
    ultimo_erro: null,
    tentativas_envio: 0,
    tentativas_cancelamento: 0,
    motivo_cancelamento: null,
    enviada_email_em: null,
    enviada_whatsapp_em: null,
    copia_profissional_em: null,
    tentativas_entrega: 0,
    alertada_em: null,
    created_at: "2026-12-10T12:00:00.000Z",
    updated_at: "2026-12-10T12:00:00.000Z",
    ...extra,
  };
}

// Recibo já emitido em produção, com PDF, pronto para a entrega.
export function reciboEmitido(extra = {}) {
  return reciboBase({ status: "emitido", ambiente: "producao", pdf_base64: PDF, ...extra });
}

// Predicado de acesso (plano com Carnê-Leão) que concede o acesso: o padrão dos testes de
// processarProfissional e da varredura, que falham fechado sem ele (R25). `liberado` vem do emissor.
export const acessoLiberado = async () => true;

export function emissorBase(extra = {}) {
  return {
    owner: OWNER,
    liberado: true,
    modo: "rebots",
    emissao_automatica: true,
    issuer_code: "psiagente-teste-1",
    emissor_ambiente: "sandbox",
    cpf_emissor: CPF_EMISSOR,
    emissor_ativo_em: ATIVADO_EM,
    ativado_em: ATIVADO_EM,
    bloqueio_codigo: null,
    ...extra,
  };
}

// Valores que o banco preenche sozinho na criação do recibo (o fake não aplica defaults).
const PADROES_DO_RECIBO = {
  pdf_base64: null,
  erro_codigo: null,
  erro_mensagem: null,
  erro_reenviavel: false,
  ultimo_erro: null,
  tentativas_envio: 0,
  tentativas_cancelamento: 0,
  tentativas_entrega: 0,
  enviada_email_em: null,
  enviada_whatsapp_em: null,
  copia_profissional_em: null,
  alertada_em: null,
};

// Simula o índice único parcial recibo_ocupa_lugar (o fake só sabe chaves únicas totais) e os
// defaults das colunas do recibo.
const OCUPAM = ["fila", "processando", "emitido", "cancelando"];
const ocupaLugar = (r) => OCUPAM.includes(r.status) || (r.status === "erro" && r.erro_reenviavel === true);

function comIndiceParcial(fake) {
  return {
    ...fake,
    from(nome) {
      const consulta = fake.from(nome);
      if (nome !== "ReciboReceitaSaude") return consulta;
      const original = consulta.executarInsert.bind(consulta);
      consulta.executarInsert = (tabela) => {
        const agora = new Date().toISOString();
        consulta.novas = consulta.novas.map((n) => ({ ...PADROES_DO_RECIBO, created_at: agora, updated_at: agora, ...n }));
        for (const nova of consulta.novas) {
          const conflito = tabela.some(
            (l) =>
              ocupaLugar(l) &&
              ocupaLugar(nova) &&
              nova.recebimento != null &&
              l.recebimento === nova.recebimento &&
              l.paciente === nova.paciente,
          );
          if (conflito) {
            return { data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "recibo_ocupa_lugar"' } };
          }
        }
        return original(tabela);
      };
      return consulta;
    },
  };
}

// Cliente da Rebots falso: nunca lança (como o real) e registra as chamadas.
export function clienteFalso({ emitir } = {}) {
  const chamadas = { emitir: [], cancelar: [] };
  return {
    chamadas,
    async emitir(params) {
      chamadas.emitir.push(params);
      await Promise.resolve();
      return emitir ? emitir(params) : { ok: true, dados: {} };
    },
    async cancelar(params) {
      chamadas.cancelar.push(params);
      await Promise.resolve();
      return { ok: true, dados: {} };
    },
  };
}

export const falha = (tipo, codigo = null, mensagem = `falha ${tipo}`) => ({ ok: false, tipo, status: 0, codigo, mensagem });

export const logMudo = { error() {}, info() {}, warn() {} };

/**
 * `linhas` são as linhas de pagamento; a linha pode trazer `_owner` (padrão OWNER) para dizer de
 * quem é. O `reciboId` delas vive na tabela RecebimentoSessao, como no banco, junto com o
 * `valor_aplicado` e o `recebimento` (e a data, na tabela Recebimento): o envio reconfere esses
 * dados contra o snapshot do recibo (R26). Um recibo em fila que nenhuma linha referencia ganha
 * sozinho UMA linha do mesmo valor e data, para os testes que só querem um recibo válido.
 * `listarLinhasDe(owner)` é a fábrica da varredura; `listarLinhas` é a já presa a OWNER.
 */
export function criarCenario({
  linhas = [],
  recibos = [],
  emissores,
  ambiente = "sandbox",
  usuarios,
  pacientes,
  maxLinhas,
} = {}) {
  const linhasDoBanco = linhas.map((l) => ({
    id: l.pagamentoId,
    recibo_receita_saude: l.reciboId ?? null,
    valor_aplicado: l.valor,
    recebimento: l.recebimentoId,
  }));
  const recebimentos = [];
  const garantirRecebimento = (id, data) => {
    if (id != null && !recebimentos.some((r) => r.id === id)) recebimentos.push({ id, data_recebimento: data });
  };
  for (const l of linhas) garantirRecebimento(l.recebimentoId, l.dataPagamento);
  for (const r of recibos) {
    if (r.status !== "fila" || r.recebimento == null) continue;
    if (linhasDoBanco.some((l) => l.recibo_receita_saude === r.id)) continue;
    linhasDoBanco.push({
      id: 90000 + r.id,
      recibo_receita_saude: r.id,
      valor_aplicado: r.valor,
      recebimento: r.recebimento,
    });
    garantirRecebimento(r.recebimento, r.data_pagamento);
  }
  const tabelas = {
    ReciboReceitaSaude: recibos,
    RecebimentoSessao: linhasDoBanco,
    Recebimento: recebimentos,
    ReceitaSaudeEmissor: emissores ?? [emissorBase({ emissor_ambiente: ambiente })],
    Usuarios: usuarios ?? [
      { id_user: OWNER, nome: "Ana Profissional", email: "profissional@example.com", role: "psicologo" },
      { id_user: ADMIN_ID, nome: "Admin Teste", email: "admin@example.com", role: "admin" },
    ],
    Paciente: pacientes ?? [{ id: 20, whatsapp_lembrete_opt_in: false }],
  };
  const supabase = comIndiceParcial(criarFakeSupabase(tabelas, { autoId: { ReciboReceitaSaude: "id" }, maxLinhas }));

  const periodos = [];
  const listarLinhasDe = (owner) => async (periodo) => {
    periodos.push({ owner, ...periodo });
    return linhas
      .filter((l) => (l._owner ?? OWNER) === owner)
      .map(({ _owner, ...l }) => ({
        ...l,
        reciboId: tabelas.RecebimentoSessao.find((r) => r.id === l.pagamentoId).recibo_receita_saude,
      }))
      .filter((l) => l.dataPagamento >= periodo.dataInicio && l.dataPagamento <= periodo.dataFim);
  };

  return { tabelas, supabase, periodos, listarLinhasDe, listarLinhas: listarLinhasDe(OWNER) };
}

// Envios de entrega injetados (e-mail ao pagador/profissional e WhatsApp). Cada tentativa fica
// registrada, inclusive as que falharam.
export function criarEnvios({ falhaEmail = () => false, aoEnviarEmail } = {}) {
  const envios = { emails: [], documentos: [] };
  return {
    envios,
    enviarEmail: async (mensagem) => {
      envios.emails.push(mensagem);
      await Promise.resolve();
      await aoEnviarEmail?.(mensagem);
      if (falhaEmail(mensagem)) throw new Error("smtp caiu");
    },
    enviarDocumento: async (documento) => {
      envios.documentos.push(documento);
      await Promise.resolve();
      return { error: null };
    },
    log: logMudo,
  };
}

// Alerta injetado: guarda o que foi enviado; `falhar` faz o envio lançar.
export function criarAlertas({ falhar = false } = {}) {
  const enviados = [];
  return {
    enviados,
    enviarAlerta: async (mensagem) => {
      enviados.push(mensagem);
      if (falhar) throw new Error("resend caiu");
    },
  };
}
