"use server";

// Ação do administrador no Receita Saúde: liberar ou bloquear o recurso para um profissional.
// Sem teste de unidade (depende de sessão); a leitura do formulário está em
// web/lib/receita-saude/tela-admin.js (testada) e a regra de quem pode alterar, em
// alterarLiberado (web/lib/data/receita-saude.js).
//
// Uma Server Action é um POST que qualquer usuário logado pode forjar, então nada aqui confia no
// navegador: do formulário só se lê o dono (uuid, conferido) e o estado desejado ("true"/"false",
// exatos). QUEM pode alterar é conferido no servidor por alterarLiberado, pela sessão
// (Usuarios.role = 'admin' lido do banco); a guarda da página é só conveniência. Se ela recusar, ou
// devolver qualquer coisa que não seja um sucesso claro, a ação falha fechada com texto em
// português. Nunca lança e nada vindo de fora é repassado cru ao navegador.
//
// Contrato do formulário: owner (uuid do profissional), liberado ("true" ou "false").

import { revalidatePath } from "next/cache";
import { alterarLiberado } from "@/lib/data/receita-saude";
import { lerPedidoDeLiberacao } from "@/lib/receita-saude/tela-admin";

const FALHA = "Não foi possível alterar a liberação. Tente de novo.";

export async function alterarLiberadoAcao(_prevState, formData) {
  try {
    const pedido = lerPedidoDeLiberacao(formData);
    if (pedido.error) return { error: pedido.error };

    const resultado = await alterarLiberado(pedido.owner, pedido.liberado);
    // Só um { mensagem } sem { error } conta como sucesso: resposta inesperada é falha.
    if (!resultado || resultado.error || typeof resultado.mensagem !== "string") {
      return { error: typeof resultado?.error === "string" && resultado.error ? resultado.error : FALHA };
    }

    // alterarLiberado já revalida; repetir aqui mantém a ação correta mesmo se isso mudar lá.
    revalidatePath("/admin/receita-saude");
    revalidatePath("/receita-saude");
    revalidatePath("/configuracoes/receita-saude");
    return { mensagem: resultado.mensagem };
  } catch (erro) {
    console.error(`[receita-saude/liberacao-acao] ${erro?.message ?? erro}`);
    return { error: FALHA };
  }
}
