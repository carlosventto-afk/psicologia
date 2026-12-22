// Registra na Rebots o callback do app (resultado assíncrono das emissões e cancelamentos).
//
//   node scripts/receita-saude-registrar-callback.mjs <sandbox|producao>
//
// Chama registrarCallback({ url: APP_BASE_URL + "/api/receita-saude/callback", token }) do
// cliente do app. Cada ambiente da Rebots (sandbox e produção) tem o SEU callback, para a mesma
// rota, com o SEU token: é o token que chega no cabeçalho que diz ao app de qual ambiente veio
// a chamada. Deve ser seguro repetir (registra de novo o mesmo endereço e token), mas o comportamento
// de `POST /endpoint` ao repetir ainda não foi confirmado (CONFERIR a do smoke).
//
// Variáveis de ambiente (nenhum valor é impresso):
//   REBOTS_API_URL, REBOTS_IDENTIFICADOR, REBOTS_MASTER_KEY   a API do ambiente pedido
//   REBOTS_CALLBACK_TOKEN_SANDBOX | REBOTS_CALLBACK_TOKEN_PRODUCAO   o token do ambiente pedido
//   APP_BASE_URL                       endereço https público do app (ex.: https://psiagente.com.br)
//   NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   para guardar o token da Rebots no
//                                      mesmo armazém do app (o token é único: um novo revoga o
//                                      anterior)
//
// RECUSA, sem nenhuma chamada de rede, se o ambiente pedido não for o de REBOTS_API_URL (evita
// registrar o token de produção na Rebots de teste ou o contrário), se faltar variável ou se o
// APP_BASE_URL não for https público.

import {
  AMBIENTES,
  NOME_DO_AMBIENTE,
  TOKEN_CALLBACK_POR_AMBIENTE,
  VARIAVEIS_SUPABASE,
  ambienteDaApiConfigurada,
  criarClienteDaRebots,
  criarSupabaseDeServico,
  descreverFalha,
  executar,
  exigirVariaveis,
  recusar,
  segredosDoAmbiente,
  urlDoCallback,
  urlPublicaDoApp,
} from "./receita-saude-comum.mjs";

const USO = "Uso: node scripts/receita-saude-registrar-callback.mjs <sandbox|producao>";
const TAMANHO_MINIMO_TOKEN = 24;

async function principal() {
  const env = process.env;
  const ambiente = process.argv[2];

  if (process.argv.length !== 3 || !AMBIENTES.includes(ambiente)) {
    recusar(`ambiente ausente ou inválido. ${USO}`);
  }

  // A trava principal vem antes de qualquer outra coisa: o ambiente pedido tem de ser o da API.
  const ambienteDaApi = ambienteDaApiConfigurada(env);
  if (ambienteDaApi !== ambiente) {
    recusar(
      `você pediu "${ambiente}", mas REBOTS_API_URL aponta para a API de ${NOME_DO_AMBIENTE[ambienteDaApi]}. ` +
        `Ajuste REBOTS_API_URL (e REBOTS_IDENTIFICADOR e REBOTS_MASTER_KEY) ou o argumento. Nada foi enviado à Rebots.`,
    );
  }

  const nomeDoToken = TOKEN_CALLBACK_POR_AMBIENTE[ambiente];
  exigirVariaveis(env, ["REBOTS_IDENTIFICADOR", "REBOTS_MASTER_KEY", nomeDoToken, "APP_BASE_URL", ...VARIAVEIS_SUPABASE]);

  const token = env[nomeDoToken].trim();
  if (token.length < TAMANHO_MINIMO_TOKEN) {
    recusar(`${nomeDoToken} é curto demais: use um valor aleatório de pelo menos ${TAMANHO_MINIMO_TOKEN} caracteres.`);
  }
  // O app descobre o ambiente pelo token: os dois iguais não deixam distinguir (e o app recusa ambos).
  const outro = TOKEN_CALLBACK_POR_AMBIENTE[ambiente === "sandbox" ? "producao" : "sandbox"];
  if (env[outro]?.trim() === token) {
    recusar(`${nomeDoToken} e ${outro} têm o mesmo valor: cada ambiente precisa de um token próprio.`);
  }

  const url = urlDoCallback(urlPublicaDoApp(env.APP_BASE_URL));

  const supabase = criarSupabaseDeServico(env);
  const cliente = criarClienteDaRebots(env, supabase);

  console.log(`Registrando o callback do ambiente ${ambiente} na Rebots.`);
  console.log(`  endereço: ${url}`);
  const r = await cliente.registrarCallback({ url, token });

  if (!r.ok) {
    console.error(`FALHOU: a Rebots não registrou o callback. Detalhe: ${descreverFalha(r, segredosDoAmbiente(env))}`);
    process.exitCode = 1;
    return;
  }
  console.log(`OK: callback do ${ambiente} registrado.`);
  console.log(
    "Deve ser seguro repetir este comando, mas o comportamento do POST /endpoint ao repetir ainda não foi confirmado (CONFERIR a): depois de repetir, confira que o callback continua chegando.",
  );
  console.log(`Confira que o app publicado tem ${nomeDoToken} com o MESMO valor usado aqui, senão o callback será recusado (401).`);
}

await executar(principal);
