// Regras do emissor do Receita Saúde (linha de ReceitaSaudeEmissor).
// Imports relativos, para rodar sob `node --test` sem o alias "@/".

import { TERMO_VERSAO } from "./constantes.js";
import { cpfComDigitosValidos, normalizarRegistroCrp } from "./validacao.js";

const soDigitos = (valor) => String(valor ?? "").replace(/\D/g, "");

/**
 * O emissor está ativo no ambiente atual da Rebots quando já foi cadastrado lá
 * (`issuer_code`, `emissor_ativo_em`), foi ativado NESTE ambiente (um emissor ativado no
 * sandbox conta como inativo em produção e pede nova ativação) e não tem bloqueio gravado.
 * Mesmos critérios que `enviarRecibo` (emissao.js) aplica antes de chamar a Rebots. Não confere
 * `modo` nem `emissao_automatica`: quem chama decide.
 * @param {object|null|undefined} emissor linha de ReceitaSaudeEmissor
 * @param {string} ambiente "sandbox" | "producao"
 * @returns {boolean}
 */
export function emissorAtivoNoAmbiente(emissor, ambiente) {
  return Boolean(
    emissor &&
      ambiente &&
      emissor.issuer_code &&
      emissor.emissor_ativo_em &&
      emissor.emissor_ambiente === ambiente &&
      !emissor.bloqueio_codigo,
  );
}

/**
 * Checklist para ativar a emissão automática. Os seis itens saem sempre, nesta ordem, para a
 * tela mostrar o passo a passo; `completo` só é verdadeiro com todos cumpridos. Quem ativa
 * (a ação do servidor) refaz esta conta: o que o navegador mostra nunca é a autoridade.
 *
 *  - cpf: CPF do cadastro com os dígitos verificadores corretos (R11: `cpfValido` do Carnê-Leão
 *    só conta dígitos);
 *  - registro: CRP que `normalizarRegistroCrp` consegue levar ao formato `CRP-UU/NNNNN`;
 *  - liberado: o administrador liberou o recurso para este profissional;
 *  - procuracao / duas_etapas: declarações do próprio profissional (datas gravadas);
 *  - termo: aceite do termo NA VERSÃO ATUAL (um aceite antigo pede novo aceite).
 *
 * `ativo` diz se o emissor já está ativo em `ambienteApi` (mesma regra de `emissorAtivoNoAmbiente`).
 *
 * @param {{ emissor?: object|null, usuario?: { cpf?: string|null, crp?: string|null }|null, ambienteApi?: string }} entrada
 * @returns {{ itens: { chave: string, ok: boolean, rotulo: string }[], completo: boolean,
 *   registroNormalizado: string|null, ativo: boolean }}
 */
export function checklistDoEmissor({ emissor, usuario, ambienteApi } = {}) {
  const registroNormalizado = normalizarRegistroCrp(usuario?.crp);

  const itens = [
    {
      chave: "cpf",
      ok: cpfComDigitosValidos(usuario?.cpf),
      rotulo: "CPF válido no seu cadastro",
    },
    {
      chave: "registro",
      ok: registroNormalizado !== null,
      rotulo: "Registro no CRP preenchido no seu cadastro (exemplo: CRP 06/12345)",
    },
    {
      chave: "liberado",
      ok: emissor?.liberado === true,
      rotulo: "Recurso liberado para a sua conta",
    },
    {
      chave: "procuracao",
      ok: Boolean(emissor?.procuracao_declarada_em),
      rotulo: "Procuração no e-CAC para a PsiAgente (opção IRPF - Carnê Leão Web)",
    },
    {
      chave: "duas_etapas",
      ok: Boolean(emissor?.duas_etapas_conferida_em),
      rotulo: "Verificação em duas etapas desativada na sua conta gov.br",
    },
    {
      chave: "termo",
      ok: Boolean(emissor?.aceite_em) && emissor?.aceite_versao === TERMO_VERSAO,
      rotulo: "Termo de autorização aceito",
    },
  ];

  return {
    itens,
    completo: itens.every((i) => i.ok),
    registroNormalizado,
    ativo: emissorAtivoNoAmbiente(emissor, ambienteApi),
  };
}

/**
 * Código do emissor na Rebots: `psi_<12 primeiros hex do id do profissional>_v<versão>`.
 * Estável (mesmo dono e versão, mesmo código); a versão sobe quando o CPF muda, porque a
 * documentação da Rebots não deixa alterar o CPF de um emissor já criado. Dono ou versão
 * inválidos lançam TypeError: um código ambíguo no cadastro da Rebots não tem volta.
 * @param {string} owner UUID do profissional (`auth.users.id`)
 * @param {number} versao inteiro >= 1
 * @returns {string}
 */
export function gerarIssuerCode(owner, versao) {
  const hex = typeof owner === "string" ? owner.toLowerCase().replace(/-/g, "") : "";
  if (!/^[0-9a-f]{12,}$/.test(hex)) {
    throw new TypeError("gerarIssuerCode: o id do profissional precisa ser um UUID.");
  }
  if (!Number.isSafeInteger(versao) || versao < 1) {
    throw new TypeError("gerarIssuerCode: a versão precisa ser um inteiro maior ou igual a 1.");
  }
  return `psi_${hex.slice(0, 12)}_v${versao}`;
}

/**
 * Trocar o CPF depois de enviar o emissor à Rebots exige um emissor novo (novo `issuer_code`).
 * Verdadeiro só quando já existe `cpf_emissor` enviado e o CPF atual do cadastro é outro
 * (compara só os dígitos). Na primeira ativação ainda não há CPF enviado: não há o que trocar.
 * @param {object|null|undefined} emissor linha de ReceitaSaudeEmissor
 * @param {string|null|undefined} cpfAtual CPF atual do cadastro do profissional
 * @returns {boolean}
 */
export function precisaNovoIssuer(emissor, cpfAtual) {
  const enviado = soDigitos(emissor?.cpf_emissor);
  if (!enviado) return false;
  return soDigitos(cpfAtual) !== enviado;
}
