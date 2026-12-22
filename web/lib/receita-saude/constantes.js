// Constantes da emissão automática de recibos do Receita Saúde via Rebots.
// O preço unitário fica só aqui: o consumo mostrado ao profissional é
// processamentos x PRECO_PROCESSAMENTO_CENTAVOS.

// Cobrado do profissional por processamento (emissão ou cancelamento), em centavos.
export const PRECO_PROCESSAMENTO_CENTAVOS = 31;

// Código de ocupação do psicólogo no Receita Saúde.
export const OCUPACAO_PSICOLOGO = 255;

// Maior valor aceito pela Rebots em um recibo (reais).
export const VALOR_MAXIMO = 99999999.99;

// Tamanho máximo da descrição do atendimento no recibo.
export const LIMITE_DESCRICAO = 255;

// Tentativas de entrega do recibo ao paciente antes de desistir e alertar.
export const LIMITE_TENTATIVAS_ENTREGA = 3;

// A varredura só reentrega um recibo emitido há pelo menos isto (minutos): a entrega
// imediata, disparada pelo callback da Rebots, ainda pode estar em curso e a varredura não
// deve disputar os canais com ela.
export const MINUTOS_ESPERA_REENTREGA_APOS_EMISSAO = 5;

// Recibo em "processando" há mais que isso (horas) gera alerta: o callback da
// Rebots reenvia por até 48 h, então 26 h já indica algo errado.
export const HORAS_PROCESSANDO_PARA_ALERTA = 26;

// Prazo (dias) para cancelar um recibo emitido; depois disso a Receita recusa (erro 60).
export const PRAZO_CANCELAMENTO_DIAS = 10;

// Versão do termo de aceite da emissão automática (data de publicação).
export const TERMO_VERSAO = "2026-12-21";

// Status em que o recibo ainda "ocupa" o pagamento (impede criar outro para ele).
export const STATUS_QUE_OCUPAM = ["fila", "processando", "emitido", "cancelando"];

// Download do PDF do recibo a partir do callback da Rebots (a URL vem de um corpo de
// requisição, então o download é limitado: tempo e tamanho).
export const PDF_TIMEOUT_MS = 15_000;
export const PDF_TAMANHO_MAXIMO_BYTES = 10 * 1024 * 1024;
