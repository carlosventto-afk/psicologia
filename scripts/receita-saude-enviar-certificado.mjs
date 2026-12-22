// Envia à Rebots o certificado digital A1 (.pfx/.p12) da PsiAgente (CNPJ da empresa), que
// assina as emissões de TODOS os profissionais. Só PRODUÇÃO: o sandbox não exige certificado.
//
//   node scripts/receita-saude-enviar-certificado.mjs <caminho-do-certificado.pfx>
//
// A senha do certificado vem SÓ da variável REBOTS_CERT_SENHA (nunca de argumento, para não ir
// parar no histórico do terminal). Outras variáveis (nenhum valor é impresso):
//   REBOTS_API_URL, REBOTS_IDENTIFICADOR, REBOTS_MASTER_KEY   a API de PRODUÇÃO
//   NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   armazém do token da Rebots (o token é
//                                      único: um novo revoga o anterior)
//
// Nunca imprime a senha, o conteúdo do arquivo nem o corpo da resposta da Rebots. Não deixe o
// .pfx dentro do repositório (*.pfx já está no .gitignore, mas guarde-o fora da pasta do projeto).

import fs from "node:fs";
import path from "node:path";
import {
  VARIAVEIS_SUPABASE,
  ambienteDaApiConfigurada,
  criarClienteDaRebots,
  criarSupabaseDeServico,
  descreverFalha,
  executar,
  exigirVariaveis,
  recusar,
  segredosDoAmbiente,
} from "./receita-saude-comum.mjs";

const USO = "Uso: node scripts/receita-saude-enviar-certificado.mjs <caminho-do-certificado.pfx>  (senha em REBOTS_CERT_SENHA)";
const TAMANHO_MAXIMO_BYTES = 5 * 1024 * 1024;

async function principal() {
  const env = process.env;
  const caminho = process.argv[2];

  if (process.argv.length !== 3 || !caminho) recusar(`informe o caminho do certificado. ${USO}`);
  if (!/\.(pfx|p12)$/i.test(caminho)) recusar("o arquivo precisa ter extensão .pfx ou .p12 (certificado A1).");

  let info;
  try {
    info = fs.statSync(caminho);
  } catch {
    recusar(`não achei o arquivo: ${path.basename(caminho)}.`);
  }
  if (!info.isFile()) recusar(`${path.basename(caminho)} não é um arquivo.`);
  if (info.size === 0) recusar(`${path.basename(caminho)} está vazio.`);
  if (info.size > TAMANHO_MAXIMO_BYTES) recusar(`${path.basename(caminho)} é grande demais para ser um certificado A1.`);

  const ambiente = ambienteDaApiConfigurada(env);
  if (ambiente !== "producao") {
    recusar(
      "REBOTS_API_URL aponta para o sandbox, que não exige certificado: este script só vale para a API de produção. Nada foi enviado.",
    );
  }
  exigirVariaveis(env, ["REBOTS_IDENTIFICADOR", "REBOTS_MASTER_KEY", "REBOTS_CERT_SENHA", ...VARIAVEIS_SUPABASE]);

  const pfx = fs.readFileSync(caminho);
  const supabase = criarSupabaseDeServico(env);
  const cliente = criarClienteDaRebots(env, supabase);

  console.log(`Enviando o certificado ${path.basename(caminho)} (${info.size} bytes) à Rebots de produção.`);
  const r = await cliente.enviarCertificado({ pfx, senha: env.REBOTS_CERT_SENHA });

  if (!r.ok) {
    console.error(`FALHOU: a Rebots não aceitou o certificado. Detalhe: ${descreverFalha(r, segredosDoAmbiente(env))}`);
    process.exitCode = 1;
    return;
  }
  console.log("OK: certificado enviado e aceito pela Rebots.");
  console.log("Quando ele vencer (ISSUE_ERROR_30/35 nos recibos) é preciso enviar o novo com este mesmo comando.");
}

await executar(principal);
