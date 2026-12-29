"use client";

import { useState } from "react";
import Link from "next/link";
import { anonimizarPaciente } from "@/lib/actions/titular";

export default function GuardaPaciente({ pacienteId, estado, liberaEmTexto, prazoAnos }) {
  const [erro, setErro] = useState(null);
  const [pending, setPending] = useState(false);

  async function anonimizar() {
    if (!window.confirm("Anonimizar apaga nome, contatos, documentos, anamnese e anotações deste paciente. Sessões e cobranças são mantidas. Não pode ser desfeito. Continuar?")) return;
    setPending(true);
    const r = await anonimizarPaciente(pacienteId);
    setPending(false);
    if (r?.error) setErro(r.error);
  }

  const texto = {
    livre: "Sem conteúdo clínico registrado: o cadastro pode ser excluído.",
    em_guarda: `Prontuário em guarda de ${prazoAnos} anos. Liberado para anonimização em ${liberaEmTexto}.`,
    vencido_ativo: "Prazo de guarda vencido. Desative o paciente para poder anonimizá-lo.",
    anonimizavel: "Prazo de guarda vencido: o paciente pode ser anonimizado.",
  }[estado];

  return (
    <div className="space-y-2">
      <h2 className="text-lg font-bold text-navy">Dados e guarda</h2>
      <p className="text-sm text-muted">{texto}</p>
      <div className="flex gap-4 text-sm">
        <Link href={`/pacientes/${pacienteId}/exportar`} className="link" prefetch={false}>
          Exportar dados do paciente
        </Link>
        {estado === "anonimizavel" && (
          <button type="button" onClick={anonimizar} disabled={pending} className="link text-red-600 disabled:opacity-50">
            {pending ? "Anonimizando..." : "Anonimizar paciente"}
          </button>
        )}
      </div>
      {erro && <p role="alert" className="text-sm text-red-600">{erro}</p>}
    </div>
  );
}
