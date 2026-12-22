import { createAdminClient } from "@/lib/supabase/admin";
import { listarLinhasParaRecibo } from "@/lib/data/carne-leao";
import { hojeISO } from "@/lib/periodo-agenda";
import { criarAcessoPermitido } from "@/lib/receita-saude/acesso";
import { ambienteDaApi, criarClienteDoAmbiente } from "@/lib/receita-saude/ambiente";
import { processarProfissional } from "@/lib/receita-saude/processar";

// Gatilho do Receita Saúde depois de um recebimento registrado no app. É chamado dentro de
// after() pelas ações de recebimento, então roda depois da resposta e NUNCA lança: qualquer falha
// vira só log, e o resultado do recebimento não muda. Sem teste de unidade: toda a decisão (modo,
// emissor ativo, liberação e plano, chave automática, elegibilidade) está em processar.js, que é
// testado; aqui só se ligam as dependências reais (inclusive o acesso por plano e liberação, R25). Pagamentos que entram fora do app (RPC do agente do WhatsApp) não
// passam por aqui: a varredura horária os pega. Nunca registrar token, chave nem corpo da Rebots.
export async function dispararAposRecebimento(owner) {
  try {
    if (!owner) return;
    const admin = createAdminClient();

    // Sem as variáveis da Rebots não há o que enviar; a varredura e a tela do recurso explicam.
    // A mensagem do erro só cita nomes de variáveis, nunca valores.
    let cliente;
    let ambiente;
    try {
      cliente = criarClienteDoAmbiente({ supabase: admin });
      ambiente = ambienteDaApi(process.env.REBOTS_API_URL);
    } catch (erro) {
      console.error(`[receita-saude] gatilho: Rebots sem configuração: ${erro?.message ?? erro}`);
      return;
    }

    await processarProfissional(admin, owner, {
      cliente,
      ambiente,
      hoje: hojeISO(),
      acessoPermitido: criarAcessoPermitido(admin),
      listarLinhas: (periodo) => listarLinhasParaRecibo({ ...periodo }, { supabase: admin, ownerId: owner }),
    });
  } catch (erro) {
    console.error(`[receita-saude] gatilho: falha para o profissional ${owner}: ${erro?.message ?? erro}`);
  }
}
