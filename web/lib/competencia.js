import { cookies } from "next/headers";
import { COOKIE_COMPETENCIA, mesEfetivo } from "@/lib/cobranca";

// Competência (mês "YYYY-MM") que vale agora para a tela: ?mes= da URL, senão o
// cookie lembrado, senão null (todos os meses). Só lê; quem grava é a Server
// Action definirCompetencia.
export async function competenciaAtual(paramMes) {
  const cookie = (await cookies()).get(COOKIE_COMPETENCIA)?.value;
  return mesEfetivo({ param: paramMes, cookie });
}
