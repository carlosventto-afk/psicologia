// Resultados deste spike (rodado no SANDBOX do Asaas): ver "Verificado no sandbox" em
// docs/superpowers/specs/2026-12-29-assinatura-cartao-recorrente-design.md.
// Feito para a chave do SANDBOX (ASAAS_API_URL do sandbox); nao rodar com a chave de producao.
// Spike: descobre o que o Asaas aceita em POST /checkouts (cartao, recorrente).
// Seguro em producao: cliente descartavel, checkouts NUNCA pagos, tudo cancelado/apagado no finally.
// Uso (da raiz do repo): node web/scripts/spike-asaas-checkout.mjs
import { readFileSync } from "node:fs";

function carregarEnv() {
  const env = {};
  for (const linha of readFileSync(new URL("../.env.local", import.meta.url), "utf8").split(/\r?\n/)) {
    const m = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
  return env;
}

// CPF ficticio com digitos verificadores validos.
function cpfFicticio() {
  const base = Array.from({ length: 9 }, () => Math.floor(Math.random() * 9));
  if (base.every((d) => d === base[0])) base[0] = (base[0] + 1) % 9;
  const dv = (ds) => {
    const soma = ds.reduce((a, d, i) => a + d * (ds.length + 1 - i), 0);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  const d1 = dv(base);
  const d2 = dv([...base, d1]);
  return [...base, d1, d2].join("");
}

const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function main() {
  const env = carregarEnv();
  const base = env.ASAAS_API_URL || "https://api.asaas.com/v3";
  const chave = env.ASAAS_API_KEY;
  if (!chave) { console.log("ASAAS_API_KEY ausente"); process.exitCode = 1; return; }
  console.log("Host:", new URL(base).host);

  async function chamar(metodo, caminho, corpo) {
    const r = await fetch(`${base}${caminho}`, {
      method: metodo,
      headers: { "Content-Type": "application/json", access_token: chave },
      body: corpo ? JSON.stringify(corpo) : undefined,
    });
    let dados = null;
    try { dados = await r.json(); } catch {}
    return { status: r.status, dados };
  }

  const agora = new Date();
  const dataSo = new Date(agora.getTime() + 24 * 3600e3).toISOString().slice(0, 10);
  const dataHora = `${dataSo} 10:00:00`;
  const cb = {
    successUrl: "https://psiagente.com.br/assinatura?ok=1",
    cancelUrl: "https://psiagente.com.br/assinatura",
    expiredUrl: "https://psiagente.com.br/assinatura",
  };
  const montar = ({ imagem, nextDueDate, cliente }) => ({
    billingTypes: ["CREDIT_CARD"],
    chargeTypes: ["RECURRENT"],
    minutesToExpire: 10,
    callback: cb,
    items: [{ name: "Teste spike", description: "Teste spike (nao pagar)", quantity: 1, value: 5.0, ...(imagem ? { imageBase64: PNG_1X1 } : {}) }],
    subscription: { cycle: "MONTHLY", ...(nextDueDate ? { nextDueDate } : {}) },
    ...cliente,
  });

  const checkouts = [];
  const extras = [];
  let clienteId = null;
  try {
    const c = await chamar("POST", "/customers", { name: "Spike Descartavel", cpfCnpj: cpfFicticio() });
    console.log("customer:", c.status, c.status < 300 ? "criado" : JSON.stringify(c.dados));
    if (c.status >= 300) { process.exitCode = 1; return; }
    clienteId = c.dados.id;
    const customer = { customer: clienteId };
    const customerData = {
      customerData: { name: "Spike Descartavel", cpfCnpj: cpfFicticio(), email: "spike@example.com", phone: "11999990000", address: "Rua Teste", addressNumber: "1", province: "Centro", postalCode: "01001000" },
    };
    const cpf2 = cpfFicticio();
    const minimo = { customerData: { name: "Spike Descartavel", cpfCnpj: cpf2, email: "spike@example.com" } };
    const so_cpf = { customerData: { name: "Spike Descartavel", cpfCnpj: cpf2 } };
    // cliente completo (email, telefone, endereco) para testar `customer`
    const c2 = await chamar("POST", "/customers", { name: "Spike Completo", cpfCnpj: cpfFicticio(), email: "spike2@example.com", mobilePhone: "11999990000", address: "Rua Teste", addressNumber: "1", province: "Centro", postalCode: "01001000" });
    console.log("customer completo:", c2.status, c2.status < 300 ? "criado" : JSON.stringify(c2.dados));
    if (c2.status < 300) extras.push(c2.dados.id);
    const completo = c2.status < 300 ? { customer: c2.dados.id } : null;
    const hoje = new Date(agora.getTime() - 3 * 3600e3).toISOString().slice(0, 10); // data de Brasilia
    const variacoes = [
      ["O: SEM cliente nenhum, nextDueDate amanha", montar({ nextDueDate: dataSo, cliente: {} })],
      ["P: SEM cliente nenhum, nextDueDate hoje", montar({ nextDueDate: hoje, cliente: {} })],
      ["Q: SEM cliente, externalReference + hoje", { ...montar({ nextDueDate: hoje, cliente: {} }), externalReference: "spike-ref-123" }],
    ];
    for (const [nome, corpo] of variacoes) {
      const r = await chamar("POST", "/checkouts", corpo);
      const ok = r.status < 300;
      console.log(`\n${nome}\n  status ${r.status}`);
      if (ok) {
        checkouts.push(r.dados.id);
        const { id, link, ...resto } = r.dados;
        console.log("  aceito; campos da resposta:", Object.keys(r.dados).join(","), "| link presente:", Boolean(link));
        void resto;
      } else {
        console.log("  erro:", JSON.stringify(r.dados?.errors ?? r.dados));
      }
    }
  } finally {
    for (const id of checkouts) {
      const r = await chamar("POST", `/checkouts/${id}/cancel`);
      console.log("cancel checkout:", r.status, r.status < 300 ? "" : JSON.stringify(r.dados));
    }
    for (const id of extras) {
      const r = await chamar("DELETE", `/customers/${id}`);
      console.log("delete customer extra:", r.status);
    }
    if (clienteId) {
      const r = await chamar("DELETE", `/customers/${clienteId}`);
      console.log("delete customer:", r.status, r.status < 300 ? "" : JSON.stringify(r.dados));
    }
  }
}

main().catch((e) => { console.log("falhou:", e.message); process.exitCode = 1; });
