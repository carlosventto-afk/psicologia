// Cliente da API v2.1 da Rebots (Receita Saúde). Só código de servidor.
//
// `baseUrl` já termina em /receita-saude/v2. Tudo é POST + JSON (exceto o certificado,
// multipart, e o reset do sandbox, DELETE) e todo corpo leva `identificador`. Nenhum
// método lança: todos devolvem
//   { ok: true, dados }
//   { ok: false, tipo, status, codigo, mensagem }
// com `tipo` em validacao | conflito | inexistente | proibido | auth | temporario.
// `status` é o HTTP (0 quando não houve resposta) e `codigo` o error_code da Rebots.
//
// Token: um único ativo (um novo revoga o anterior), guardado no `armazem`. Em 401 a
// chamada renova UMA vez e repete UMA vez; a renovação é serializada pela reserva do
// armazém (entre chamadas concorrentes e entre instâncias): quem perde a reserva espera
// e relê o token em vez de pedir outro. A master key e o token nunca vão a log nem às
// mensagens devolvidas.

const TIMEOUT_MS = 20_000;
// A reserva cobre o /auth/token mais lento possível (o timeout acima) com folga.
const RESERVA_RENOVACAO_SEGUNDOS = 30;

const TIPO_POR_STATUS = {
  400: "validacao",
  401: "auth",
  403: "proibido",
  409: "conflito",
  422: "inexistente",
};

function tipoDoStatus(status) {
  if (TIPO_POR_STATUS[status]) return TIPO_POR_STATUS[status];
  // Limite de taxa, timeout do servidor e 5xx: vale tentar de novo depois.
  if (status === 408 || status === 429 || status >= 500) return "temporario";
  // Outro 4xx (rota, método, tamanho): a Rebots recusou o pedido como veio.
  if (status >= 400 && status < 500) return "validacao";
  // 1xx/3xx não fazem parte do contrato: trata como falha passageira.
  return "temporario";
}

function falha(tipo, status, codigo, mensagem) {
  return { ok: false, tipo, status, codigo, mensagem };
}

function mascarar(texto, segredos) {
  let saida = String(texto);
  for (const segredo of segredos) {
    if (segredo) saida = saida.split(segredo).join("***");
  }
  return saida;
}

function lerJson(texto) {
  try {
    const json = JSON.parse(texto);
    return json !== null && typeof json === "object" ? json : null;
  } catch {
    return null;
  }
}

function soDigitos(valor) {
  return String(valor ?? "").replace(/\D/g, "");
}

// Resposta HTTP (ou falha de rede) -> { ok, ... }.
function interpretar(resposta, segredos) {
  if (resposta.erroDeRede) {
    // Só o nome do erro e o código da causa (ex.: ECONNRESET): nada que possa carregar segredo.
    const nome = resposta.erroDeRede?.name ?? "Error";
    const causa = resposta.erroDeRede?.cause?.code;
    const detalhe = typeof causa === "string" ? `${nome}, ${causa}` : nome;
    return falha("temporario", 0, null, `Falha de rede ou tempo esgotado ao chamar a Rebots (${detalhe}).`);
  }
  const { status, json } = resposta;
  if (status >= 200 && status < 300) return { ok: true, dados: json ?? {} };

  const codigo = typeof json?.error_code === "string" ? json.error_code : null;
  const mensagem =
    typeof json?.error_message === "string" && json.error_message.trim()
      ? json.error_message
      : `Resposta HTTP ${status} da Rebots.`;
  return falha(tipoDoStatus(status), status, codigo, mascarar(mensagem, segredos));
}

export function criarClienteRebots({
  baseUrl,
  identificador,
  masterKey,
  armazem,
  fetchImpl = fetch,
  esperar = (ms) => new Promise((resolver) => setTimeout(resolver, ms)),
}) {
  const base = String(baseUrl).replace(/\/+$/, "");

  // Uma requisição (POST, salvo `metodo`). Nunca lança: falha de rede e timeout voltam como `erroDeRede`.
  async function requisitar(rota, { token, corpoJson, montarFormulario, metodo = "POST" }) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    let body;
    if (montarFormulario) {
      // O fetch define o Content-Type multipart (com o boundary) sozinho.
      body = montarFormulario();
    } else {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(corpoJson);
    }
    try {
      const resposta = await fetchImpl(`${base}${rota}`, {
        method: metodo,
        headers,
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const texto = await resposta.text();
      return { status: resposta.status, json: lerJson(texto) };
    } catch (erroDeRede) {
      return { erroDeRede };
    }
  }

  // Pede um token novo (o que revoga o anterior). { ok: true, token } | falha.
  async function autenticar() {
    const resposta = await requisitar("/auth/token", {
      corpoJson: { identificador, master_key: masterKey },
    });
    const r = interpretar(resposta, [masterKey]);
    if (!r.ok) {
      if (r.tipo === "temporario") return r;
      return falha("auth", r.status, r.codigo, `A Rebots recusou as credenciais: ${r.mensagem}`);
    }
    const token = r.dados.access_token;
    if (typeof token !== "string" || token === "") {
      return falha("temporario", resposta.status, null, "A Rebots não devolveu o token de acesso.");
    }
    return { ok: true, token };
  }

  async function liberarReserva() {
    try {
      await armazem.liberarReserva?.();
    } catch {
      // A reserva vence sozinha; soltar é só para não fazer os outros esperarem à toa.
    }
  }

  // Renovação serializada. `tokenUsado` é o token que acabou de ser recusado (ou null).
  // Devolve { ok: true, token } com um token a tentar, ou uma falha.
  async function renovar(tokenUsado, estado) {
    // Alguém pode já ter renovado: o token guardado mudou desde que o usamos.
    const guardado = await armazem.ler();
    if (guardado && guardado !== tokenUsado) return { ok: true, token: guardado };

    if (await armazem.tentarReservarRenovacao(RESERVA_RENOVACAO_SEGUNDOS)) {
      let gravado = false;
      try {
        // A outra renovação pode ter terminado entre a leitura acima e a reserva: nesse
        // caso pedir outro token revogaria o dela, e o dela já serve.
        const depois = await armazem.ler();
        if (depois && depois !== tokenUsado) return { ok: true, token: depois };

        estado.autenticacoes += 1;
        const novo = await autenticar();
        if (!novo.ok) return novo;
        // Grava e solta a reserva, mas só se ela ainda for nossa. Se venceu e outro a tomou,
        // o armazém não sobrescreve nada e devolve o token guardado: o novo dono renova (e
        // revoga o nosso), então o que ele gravou é o que vale. Se ainda não gravou nada
        // de novo (guardado nulo ou o mesmo já recusado), o nosso é o melhor palpite.
        const resultado = await armazem.gravar(novo.token);
        gravado = true; // a reserva já foi tratada (liberarReserva só solta a que é dela)
        if (resultado?.gravado === false && resultado.token && resultado.token !== tokenUsado) {
          return { ok: true, token: resultado.token };
        }
        return novo;
      } finally {
        if (!gravado) await liberarReserva();
      }
    }

    const outro = await armazem.aguardarOutraRenovacao(tokenUsado, esperar);
    if (outro) return { ok: true, token: outro };
    return falha("auth", 401, null, "Não foi possível obter um token novo da Rebots (a renovação em andamento não terminou).");
  }

  async function tokenAtual(estado) {
    const guardado = await armazem.ler();
    if (guardado) return { ok: true, token: guardado };
    return renovar(null, estado);
  }

  async function chamar(rota, { corpoJson, montarFormulario, metodo }) {
    try {
      const estado = { autenticacoes: 0 };
      const inicial = await tokenAtual(estado);
      if (!inicial.ok) return inicial;

      let token = inicial.token;
      let resposta = await requisitar(rota, { token, corpoJson, montarFormulario, metodo });
      // Renova uma vez e repete uma vez. Um token que ESTA chamada acabou de obter e foi
      // recusado não se renova de novo: seria pedir outro token à toa (e revogar o de outros).
      if (resposta.status === 401 && estado.autenticacoes === 0) {
        const renovado = await renovar(token, estado);
        if (!renovado.ok) return renovado;
        token = renovado.token;
        resposta = await requisitar(rota, { token, corpoJson, montarFormulario, metodo });
      }
      return interpretar(resposta, [masterKey, token]);
    } catch {
      return falha("temporario", 0, null, "Erro inesperado ao chamar a Rebots (armazém do token indisponível ou falha interna).");
    }
  }

  const comIdentificador = (campos) => ({ identificador, ...campos });

  return {
    async ativarEmissor({ issuerCode, cpf, occupationCode, registration }) {
      return chamar("/issuers", {
        corpoJson: comIdentificador({
          issuer_code: issuerCode,
          cpf: soDigitos(cpf),
          action: "enable",
          occupation_code: Number(occupationCode),
          registration: String(registration),
        }),
      });
    },

    async desativarEmissor({ issuerCode }) {
      return chamar("/issuers", {
        corpoJson: comIdentificador({ issuer_code: issuerCode, action: "disable" }),
      });
    },

    // date: "YYYY-MM-DD" (vai como "YYYY-MM-DDT00:00:00"). Sem o campo `test`.
    async emitir({ issuerCode, receiptId, payer, beneficiary, amount, date, description }) {
      const id = Number(receiptId);
      const valor = Number(amount);
      if (!Number.isSafeInteger(id) || id <= 0) {
        return falha("validacao", 0, null, "receipt_id deve ser um número inteiro positivo.");
      }
      if (!Number.isFinite(valor)) {
        return falha("validacao", 0, null, "amount deve ser um número.");
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) {
        return falha("validacao", 0, null, "date deve estar no formato YYYY-MM-DD.");
      }
      return chamar("/receipts", {
        corpoJson: comIdentificador({
          action: "issue",
          issuer_code: issuerCode,
          receipt_id: id,
          payer: soDigitos(payer),
          beneficiary: soDigitos(beneficiary),
          amount: valor,
          date: `${date}T00:00:00`,
          description,
        }),
      });
    },

    async cancelar({ issuerCode, receiptId, reason }) {
      const id = Number(receiptId);
      if (!Number.isSafeInteger(id) || id <= 0) {
        return falha("validacao", 0, null, "receipt_id deve ser um número inteiro positivo.");
      }
      return chamar("/receipts", {
        corpoJson: comIdentificador({ action: "cancel", issuer_code: issuerCode, receipt_id: id, reason }),
      });
    },

    // Um callback para a plataforma toda; a Rebots o chama com o `token` no cabeçalho.
    async registrarCallback({ url, token }) {
      return chamar("/endpoint", { corpoJson: comIdentificador({ url, token }) });
    },

    async enviarCertificado({ pfx, senha }) {
      // Formulário novo a cada tentativa: o corpo precisa estar inteiro na repetição após o 401.
      const montarFormulario = () => {
        const formulario = new FormData();
        formulario.append("identificador", identificador);
        formulario.append("certificate", new Blob([pfx]), "certificado.pfx");
        formulario.append("password", senha);
        return formulario;
      };
      return chamar("/client/certificate", { montarFormulario });
    },

    // DELETE /sandbox/reset: apaga os dados do cliente de teste. Só existe no sandbox; com a
    // base de produção recusa sem chamar a rede (mesmo critério de ambienteDaApi: "sandbox."
    // no host). O corpo leva só o `identificador`, como o resto da API (formato do reset ainda
    // não conferido contra o sandbox real: ver o smoke).
    async resetarSandbox() {
      let host = "";
      try {
        host = new URL(base).hostname.toLowerCase();
      } catch {
        // URL inválida: cai na recusa abaixo.
      }
      if (!host.includes("sandbox.")) {
        return falha("validacao", 0, null, "O reset só existe no sandbox: a API configurada não é a do sandbox.");
      }
      return chamar("/sandbox/reset", { metodo: "DELETE", corpoJson: comIdentificador({}) });
    },
  };
}
