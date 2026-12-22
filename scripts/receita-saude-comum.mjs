// Utilidades dos scripts de operação do Receita Saúde (Rebots):
//   receita-saude-registrar-callback.mjs, receita-saude-enviar-certificado.mjs e
//   smoke_receita_saude_sandbox.mjs.
//
// Os scripts reaproveitam o cliente de verdade do app (web/lib/receita-saude/), importado por
// caminho relativo (sem o alias "@/"): nada de HTTP reescrito aqui. O token da Rebots é ÚNICO
// (um novo revoga o anterior), por isso os scripts usam o mesmo armazém de token do app (tabela
// ReceitaSaudeToken, pelo cliente Supabase com a chave de serviço): assim não derrubam o token
// que o app está usando.
//
// Convenções: configuração só por variável de ambiente (nunca por argumento); nenhum valor de
// variável secreta é impresso; recusa de uso/configuração lança `Recusa` (saída 2) e falha de
// execução sai com 1; ninguém chama process.exit() (no Windows derruba o script com conexões
// abertas): quem usa `executar` apenas define process.exitCode.

import { createRequire } from "node:module";
import { criarClienteDoAmbiente, ambienteDaApi } from "../web/lib/receita-saude/ambiente.js";

export const AMBIENTES = ["sandbox", "producao"];
export const CAMINHO_CALLBACK = "/api/receita-saude/callback";
// Como o ambiente aparece nas mensagens.
export const NOME_DO_AMBIENTE = { sandbox: "sandbox", producao: "produção" };
export const TOKEN_CALLBACK_POR_AMBIENTE = {
  sandbox: "REBOTS_CALLBACK_TOKEN_SANDBOX",
  producao: "REBOTS_CALLBACK_TOKEN_PRODUCAO",
};
// O armazém do token vive no banco do app: os scripts precisam do mesmo acesso de serviço.
export const VARIAVEIS_SUPABASE = ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"];

// Nomes das variáveis cujo VALOR nunca pode aparecer em saída nenhuma.
const VARIAVEIS_SECRETAS = [
  "REBOTS_MASTER_KEY",
  "REBOTS_CALLBACK_TOKEN_SANDBOX",
  "REBOTS_CALLBACK_TOKEN_PRODUCAO",
  "REBOTS_CERT_SENHA",
  "SUPABASE_SERVICE_ROLE_KEY",
  "RECEITA_SAUDE_CRON_SECRET",
];

// Recusa de uso ou de configuração: não houve (nem deve haver) chamada de rede.
export class Recusa extends Error {}

export function recusar(mensagem) {
  throw new Recusa(mensagem);
}

// Valores atuais das variáveis secretas, para mascarar em qualquer texto que vá ao console.
export function segredosDoAmbiente(env = process.env) {
  return VARIAVEIS_SECRETAS.map((nome) => env[nome]).filter((valor) => typeof valor === "string" && valor.trim() !== "");
}

export function mascarar(texto, segredos = []) {
  let saida = String(texto ?? "");
  for (const segredo of segredos) saida = saida.split(segredo).join("***");
  return saida;
}

// Texto que veio de fora (resposta da Rebots, erro de biblioteca) pronto para o console:
// sem segredos, sem nada que pareça CPF ou CNPJ, e curto.
export function limpar(texto, segredos = []) {
  const semDocumentos = mascarar(texto, segredos)
    .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, "[CNPJ]")
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, "[CPF]")
    .replace(/\s+/g, " ")
    .trim();
  return semDocumentos.length > 240 ? `${semDocumentos.slice(0, 240)}...` : semDocumentos;
}

// Resultado { ok: false, ... } do cliente da Rebots em uma linha, sem segredos.
export function descreverFalha(r, segredos = []) {
  const http = r.status ? `HTTP ${r.status}` : "sem resposta";
  const codigo = r.codigo ? `, código ${r.codigo}` : "";
  return `tipo ${r.tipo}, ${http}${codigo}: ${limpar(r.mensagem, segredos)}`;
}

function vazia(valor) {
  return typeof valor !== "string" || valor.trim() === "";
}

// Recusa se alguma das variáveis faltar (ou estiver vazia), citando só os NOMES.
export function exigirVariaveis(env, nomes) {
  const faltando = nomes.filter((nome) => vazia(env[nome]));
  if (faltando.length > 0) {
    recusar(`variável(is) de ambiente ausente(s): ${faltando.join(", ")}. Defina-as no terminal antes de rodar (os valores nunca são impressos).`);
  }
}

// Ambiente (sandbox | producao) indicado por REBOTS_API_URL. A URL tem de ser https: a master
// key viaja no corpo da primeira chamada.
export function ambienteDaApiConfigurada(env) {
  exigirVariaveis(env, ["REBOTS_API_URL"]);
  let url;
  try {
    url = new URL(env.REBOTS_API_URL);
  } catch {
    recusar("REBOTS_API_URL não é uma URL válida: sem ela não dá para saber se a Rebots é sandbox ou produção.");
  }
  if (url.protocol !== "https:") recusar("REBOTS_API_URL precisa começar com https:// (a chave mestra viaja nas chamadas).");
  return ambienteDaApi(env.REBOTS_API_URL);
}

function hostNaoPublico(host) {
  const h = host.toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (h.startsWith("[")) return true; // IPv6 literal: use um domínio
  const ip = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (ip) {
    const [a, b] = [Number(ip[1]), Number(ip[2])];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  return !h.includes(".");
}

// APP_BASE_URL: o sandbox da Rebots só dispara callback para um endereço https público.
export function urlPublicaDoApp(valor) {
  let url;
  try {
    url = new URL(valor);
  } catch {
    recusar("APP_BASE_URL não é uma URL válida (exemplo do formato: https://psiagente.com.br).");
  }
  if (url.protocol !== "https:") {
    recusar("APP_BASE_URL precisa começar com https://: a Rebots só chama callback em endereço https público.");
  }
  if (hostNaoPublico(url.hostname)) {
    recusar("APP_BASE_URL aponta para um endereço local ou privado: a Rebots só chama callback em endereço público.");
  }
  return url;
}

export function urlDoCallback(appBaseUrl) {
  return new URL(CAMINHO_CALLBACK, appBaseUrl).toString();
}

// Cliente Supabase com a chave de serviço. O @supabase/supabase-js mora em web/node_modules,
// então é carregado a partir de web/ (os scripts da raiz não o têm por caminho ascendente).
export function criarSupabaseDeServico(env) {
  let createClient;
  try {
    const requireDaWeb = createRequire(new URL("../web/package.json", import.meta.url));
    ({ createClient } = requireDaWeb("@supabase/supabase-js"));
  } catch {
    recusar("não encontrei @supabase/supabase-js em web/node_modules: rode npm install dentro de web/.");
  }
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

// Cliente da Rebots do app (mesmas variáveis REBOTS_*, armazém de token do banco).
export function criarClienteDaRebots(env, supabase) {
  return criarClienteDoAmbiente({ env, supabase });
}

// Roda `principal` e traduz o resultado em código de saída, sem process.exit().
export async function executar(principal, env = process.env) {
  try {
    await principal();
  } catch (erro) {
    if (erro instanceof Recusa) {
      console.error(`RECUSADO: ${erro.message}`);
      process.exitCode = 2;
    } else {
      console.error(`ERRO inesperado: ${limpar(`${erro?.name ?? "Error"}: ${erro?.message ?? erro}`, segredosDoAmbiente(env))}`);
      process.exitCode = 1;
    }
  }
}
