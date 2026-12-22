// Ambiente da Rebots (sandbox | producao) e montagem do cliente a partir das variáveis
// de ambiente. Só código de servidor.
//
// Variáveis lidas (nunca impressas): REBOTS_API_URL, REBOTS_IDENTIFICADOR,
// REBOTS_MASTER_KEY. O ambiente é deduzido do host da URL: o sandbox da Rebots tem
// "sandbox." no host; qualquer outro host é produção.

import { criarClienteRebots } from "./rebots-client.js";
import { criarArmazemDeToken } from "./token-store.js";

export function ambienteDaApi(baseUrl) {
  let host;
  try {
    host = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    // Sem URL válida não dá para saber o ambiente: melhor falhar do que cair em produção.
    throw new Error("REBOTS_API_URL ausente ou inválida: não dá para saber se a Rebots é sandbox ou produção.");
  }
  return host.includes("sandbox.") ? "sandbox" : "producao";
}

// `fetchImpl` e `esperar` são opcionais e só existem para os testes.
export function criarClienteDoAmbiente({ env = process.env, supabase, fetchImpl, esperar }) {
  const faltando = ["REBOTS_API_URL", "REBOTS_IDENTIFICADOR", "REBOTS_MASTER_KEY"].filter((nome) => !env[nome]);
  if (faltando.length > 0) {
    throw new Error(`Variáveis de ambiente da Rebots ausentes: ${faltando.join(", ")}.`);
  }
  if (!supabase) {
    throw new Error("criarClienteDoAmbiente precisa do client do Supabase (supabase) para guardar o token.");
  }

  const baseUrl = env.REBOTS_API_URL;
  const opcionais = {};
  if (fetchImpl) opcionais.fetchImpl = fetchImpl;
  if (esperar) opcionais.esperar = esperar;

  return criarClienteRebots({
    baseUrl,
    identificador: env.REBOTS_IDENTIFICADOR,
    masterKey: env.REBOTS_MASTER_KEY,
    armazem: criarArmazemDeToken(supabase, ambienteDaApi(baseUrl)),
    ...opcionais,
  });
}
