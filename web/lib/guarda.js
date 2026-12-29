// Guarda do prontuario e exportacao de dados do paciente (LGPD art. 18).
// Prazo: 20 anos a partir do ultimo registro clinico (decisao do dono em 2026-12-29;
// a confirmar na revisao juridica). Mantem em sincronia com o default de
// public.anonimizar_paciente (migration 20261229000002).

export const PRAZO_GUARDA_ANOS = 20;

export function situacaoGuarda({ temConteudoClinico, ativo, ultimoRegistro, hoje = new Date() }) {
  if (!temConteudoClinico) return { estado: "livre", liberaEm: null };

  const liberaEm = new Date(ultimoRegistro);
  liberaEm.setUTCFullYear(liberaEm.getUTCFullYear() + PRAZO_GUARDA_ANOS);

  if (hoje < liberaEm) return { estado: "em_guarda", liberaEm };
  return { estado: ativo ? "vencido_ativo" : "anonimizavel", liberaEm };
}

// Remove campos internos (owner) em qualquer nivel antes de entregar ao titular.
export function montarExportacao(dados) {
  return JSON.parse(JSON.stringify(dados, (chave, valor) => (chave === "owner" ? undefined : valor)));
}
