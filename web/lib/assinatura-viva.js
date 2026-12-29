// Assinatura "viva" = existe um asaas_subscription_id E ja tivemos alguma
// confirmacao de status pra ela (ativa/inadimplente). Com status vazio e' um
// checkout abandonado; "cancelada" com id sobrando tambem nao conta.
// Compartilhado pela pagina /assinatura e pelas Server Actions.
export function temAssinaturaViva(usuario) {
  return (
    Boolean(usuario?.asaas_subscription_id) &&
    Boolean(usuario?.assinatura_status) &&
    usuario.assinatura_status !== "cancelada"
  );
}
