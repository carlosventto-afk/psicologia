// scripts/n8n-receita-saude-processar/01-workflow.mjs
//
// Cria (idempotente) o workflow n8n "Receita Saúde - Processar (hora em hora)":
// Schedule Trigger de hora em hora + HTTP Request POST em
// /api/receita-saude/processar com o header x-cron-secret vindo de uma
// credencial httpHeaderAuth (mesmo padrao de scripts/n8n-nfse-reprocessar/01-workflow.mjs).
//
// A rota cria e envia os recibos pendentes, reentrega os emitidos e alerta o
// profissional por e-mail; nunca reemite um recibo em erro.
//
// Variaveis de ambiente necessarias:
//   N8N_BASE_URL                 URL base do n8n
//   N8N_API_KEY                  chave da API do n8n
//   APP_BASE_URL                 URL base do app (ex.: https://psiagente.com.br)
//   RECEITA_SAUDE_CRON_SECRET    mesmo valor configurado no app
//
// Rodar da raiz do repo: node scripts/n8n-receita-saude-processar/01-workflow.mjs
// Ids criados ficam em scripts/n8n-receita-saude-processar/ids.json (reexecucao
// reaproveita a credencial e atualiza o workflow).
import fs from "node:fs";
import path from "node:path";
import { n8nRequest } from "../n8n-agente-whatsapp/lib.mjs";

const obrigatorias = ["N8N_BASE_URL", "N8N_API_KEY", "APP_BASE_URL", "RECEITA_SAUDE_CRON_SECRET"];
for (const nome of obrigatorias) {
  if (!process.env[nome]) {
    console.error(`Defina ${nome} no ambiente antes de rodar este script.`);
    process.exit(1);
  }
}

const appUrl = new URL(process.env.APP_BASE_URL);
const url = new URL("/api/receita-saude/processar", appUrl).toString();

const idsPath = path.resolve("scripts/n8n-receita-saude-processar/ids.json");
const ids = fs.existsSync(idsPath) ? JSON.parse(fs.readFileSync(idsPath, "utf8")) : {};
ids.credenciais = ids.credenciais || {};
ids.workflows = ids.workflows || {};
const salvar = () => fs.writeFileSync(idsPath, JSON.stringify(ids, null, 2));

const NOME_CREDENCIAL = "Receita Saude Cron Secret - psiagente";
const NOME_WORKFLOW = "Receita Saúde - Processar (hora em hora)";

let credId = ids.credenciais.receitaSaudeCronSecret;
if (credId) {
  console.log(`Credencial "${NOME_CREDENCIAL}" já existe (${credId}), reaproveitando.`);
} else {
  const criada = await n8nRequest("POST", "/credentials", {
    name: NOME_CREDENCIAL,
    type: "httpHeaderAuth",
    data: {
      name: "x-cron-secret",
      value: process.env.RECEITA_SAUDE_CRON_SECRET,
      allowedHttpRequestDomains: "domains",
      allowedDomains: appUrl.hostname,
    },
  });
  credId = criada.id;
  ids.credenciais.receitaSaudeCronSecret = credId;
  salvar();
  console.log(`Credencial "${NOME_CREDENCIAL}" criada, id=${credId}`);
}

const definicao = {
  name: NOME_WORKFLOW,
  nodes: [
    {
      parameters: { rule: { interval: [{ field: "hours", hoursInterval: 1 }] } },
      type: "n8n-nodes-base.scheduleTrigger",
      typeVersion: 1.2,
      position: [0, 0],
      id: "b5e1c002-0000-4000-8000-000000000001",
      name: "Agendamento",
    },
    {
      parameters: {
        method: "POST",
        url,
        authentication: "genericCredentialType",
        genericAuthType: "httpHeaderAuth",
        options: {},
      },
      type: "n8n-nodes-base.httpRequest",
      typeVersion: 4.4,
      position: [240, 0],
      id: "b5e1c002-0000-4000-8000-000000000002",
      name: "Chamar rota",
      credentials: { httpHeaderAuth: { id: credId, name: NOME_CREDENCIAL } },
    },
  ],
  connections: {
    Agendamento: { main: [[{ node: "Chamar rota", type: "main", index: 0 }]] },
  },
  settings: { executionOrder: "v1" },
};

if (ids.workflows.receitaSaudeProcessar) {
  const atualizado = await n8nRequest("PUT", `/workflows/${ids.workflows.receitaSaudeProcessar}`, definicao);
  console.log(`Workflow "${NOME_WORKFLOW}" atualizado, id=${atualizado.id}`);
} else {
  const criado = await n8nRequest("POST", "/workflows", definicao);
  ids.workflows.receitaSaudeProcessar = criado.id;
  salvar();
  console.log(`Workflow "${NOME_WORKFLOW}" criado, id=${criado.id}`);
  // Workflow criado via API nasce inativo; ativa explicitamente.
  await n8nRequest("PATCH", `/workflows/${criado.id}`, { active: true }).catch(async () => {
    await n8nRequest("POST", `/workflows/${criado.id}/activate`);
  });
  console.log(`Workflow "${NOME_WORKFLOW}" ativado.`);
}
