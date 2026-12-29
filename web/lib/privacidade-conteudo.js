// Conteudo comum da Politica de Privacidade e do Termo de Operador.
// ATENCAO: paises e dados tratados por suboperador precisam de conferencia do
// dono antes de o texto deixar de ser minuta.

export const VERSAO_TEXTO = "2026-12-28";

// Mantem em sincronia com a migration 20261228000001 (pg_cron).
export const RETENCAO = { chatDias: 30, auditoriaDias: 90 };

export const SUBOPERADORES = [
  {
    nome: "Supabase",
    pais: "Brasil (região São Paulo)",
    finalidade: "Banco de dados e login",
    dados: "Todos os dados cadastrais, financeiros, fiscais e de prontuário",
  },
  {
    nome: "Servidor próprio (VPS) com EasyPanel",
    pais: "Brasil",
    finalidade: "Hospedagem do aplicativo, da Evolution API (WhatsApp) e do n8n",
    dados: "Dados em trânsito pelo aplicativo e mensagens do agente de WhatsApp",
  },
  {
    nome: "Google Gemini",
    pais: "Estados Unidos",
    finalidade: "Interpretação das mensagens enviadas ao agente de WhatsApp",
    dados: "Texto das mensagens do profissional ao agente, que pode citar pacientes",
  },
  {
    nome: "Resend",
    pais: "Estados Unidos",
    finalidade: "Envio de e-mails (cobranças, notas fiscais, avisos)",
    dados: "Nome e e-mail do destinatário e o conteúdo do e-mail",
  },
  {
    nome: "Asaas",
    pais: "Brasil",
    finalidade: "Cobrança das assinaturas do PsiAgente",
    dados: "Nome, CPF e e-mail do profissional assinante",
  },
  {
    nome: "Rebots",
    pais: "Brasil",
    finalidade: "Envio de dados à Receita Saúde",
    dados: "Dados fiscais do profissional e do pagador (CPF, valores, datas)",
  },
  {
    nome: "Provedores de NFS-e e órgãos fiscais",
    pais: "Brasil",
    finalidade: "Emissão da Nota Fiscal de Serviço eletrônica",
    dados: "Dados do tomador (nome, CPF) e do serviço prestado",
  },
];
