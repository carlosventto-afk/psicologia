// Estado da ciencia da Politica de Privacidade de um paciente. So informativo:
// nada no sistema bloqueia por falta de ciencia.

export function statusCiencia(registros, versaoAtual) {
  if (!registros || registros.length === 0) return { estado: "pendente", ultima: null };
  const ultima = [...registros].sort((a, b) => new Date(b.registrado_em) - new Date(a.registrado_em))[0];
  return { estado: ultima.versao_texto === versaoAtual ? "ciente" : "versao_anterior", ultima };
}

export function rotuloMetodo(metodo) {
  return metodo === "manual" ? "registrada pela profissional" : "pelo link do paciente";
}

export function rotuloDeclarante(reg) {
  return reg.declarante === "responsavel" ? `responsável legal: ${reg.nome_declarante}` : "o próprio paciente";
}
