// Quem pode usar a emissão automática do Receita Saúde (só servidor). A criação e o envio de recibos
// feitos sem um clique do profissional (gatilho, varredura) e o "Emitir todos" conferem aqui o que
// as demais ações já conferem no porteiro (obterContexto, lib/actions/receita-saude.js): o emissor
// precisa estar liberado pelo administrador e o plano do profissional precisa incluir o Carnê-Leão.
// Sem isso, tirar a liberação ou rebaixar o plano não pararia a emissão automática.
//
// Imports relativos, para rodar sob `node --test` sem o alias "@/".

import { PLANOS } from "../planos.js";

/**
 * Cria o predicado `acessoPermitido(owner, emissor)` que processarProfissional recebe em `deps`.
 * Falha fechada: emissor sem `liberado === true`, usuário sem cadastro, plano sem Carnê-Leão ou erro
 * de leitura do banco dão `false` (o erro vai para o log só com o código, nunca a mensagem do banco).
 * @param {object} admin cliente do Supabase com chave de serviço
 * @param {{ log?: Pick<Console, "error"> }} [opcoes]
 * @returns {(owner: string, emissor: object|null|undefined) => Promise<boolean>}
 */
export function criarAcessoPermitido(admin, { log = console } = {}) {
  return async function acessoPermitido(owner, emissor) {
    if (emissor?.liberado !== true) return false;
    const { data, error } = await admin.from("Usuarios").select("plano").eq("id_user", owner).maybeSingle();
    if (error) {
      log.error(`[receita-saude/acesso] leitura do plano falhou (código ${error.code ?? "desconhecido"}); acesso negado.`);
      return false;
    }
    return PLANOS[data?.plano]?.temCarneLeao === true;
  };
}
