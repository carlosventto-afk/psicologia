"use server";

import { cookies } from "next/headers";
import { COOKIE_COMPETENCIA, mesFiltroValido } from "@/lib/cobranca";

const UM_ANO = 60 * 60 * 24 * 365;

// Lembra a competência escolhida ("YYYY-MM"); qualquer outro valor (null, "todos",
// lixo) apaga o cookie e volta a valer "todos os meses". Gravar o cookie dentro
// de uma Server Action já faz a tela atual ser renderizada de novo.
export async function definirCompetencia(mes) {
  const armazem = await cookies();
  const valido = mesFiltroValido(mes);
  if (!valido) {
    armazem.delete(COOKIE_COMPETENCIA);
    return;
  }
  armazem.set(COOKIE_COMPETENCIA, valido, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: UM_ANO,
    secure: process.env.NODE_ENV === "production",
  });
}
