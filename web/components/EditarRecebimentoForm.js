"use client";

import { useState, useTransition } from "react";
import { editarRecebimento } from "@/lib/actions/cobrancas";

export default function EditarRecebimentoForm({ cobrancaId, recebimento, contas }) {
  const [editando, setEditando] = useState(false);
  const [erro, setErro] = useState(null);
  const [pending, startTransition] = useTransition();

  function salvar(e) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setErro(null);
    startTransition(async () => {
      const r = await editarRecebimento(cobrancaId, {
        data: fd.get("data_recebimento"),
        conta: Number(fd.get("conta")),
        forma: fd.get("forma_pagamento"),
      });
      if (r?.error) setErro(r.error);
      else setEditando(false);
    });
  }

  if (!editando) {
    return (
      <button
        type="button"
        onClick={() => setEditando(true)}
        className="text-xs link mt-1"
      >
        Editar pagamento
      </button>
    );
  }

  const nomeConta = contas.find((c) => c.id === recebimento.conta)?.nome ?? "";

  return (
    <form onSubmit={salvar} className="mt-2 space-y-3 rounded border border-border p-3">
      <div>
        <label htmlFor="edit-data" className="block text-sm font-semibold text-navy">
          Data do recebimento
        </label>
        <input
          id="edit-data"
          name="data_recebimento"
          type="date"
          required
          defaultValue={String(recebimento.data_recebimento).slice(0, 10)}
          className="field"
        />
      </div>

      <div>
        <label htmlFor="edit-conta" className="block text-sm font-semibold text-navy">
          Conta
        </label>
        <select id="edit-conta" name="conta" required defaultValue={recebimento.conta} className="field">
          {contas.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nome}
            </option>
          ))}
          {!contas.some((c) => c.id === recebimento.conta) && (
            <option value={recebimento.conta}>{nomeConta || "Conta removida"}</option>
          )}
        </select>
      </div>

      <div>
        <label htmlFor="edit-forma" className="block text-sm font-semibold text-navy">
          Forma de pagamento
        </label>
        <select id="edit-forma" name="forma_pagamento" required defaultValue={recebimento.forma_pagamento} className="field">
          <option value="Dinheiro">Dinheiro</option>
          <option value="Pix">Pix</option>
          <option value={"Cartão"}>{"Cartão"}</option>
        </select>
      </div>

      {erro && <p className="text-sm text-red-600">{erro}</p>}

      <div className="flex gap-2">
        <button type="submit" disabled={pending} className="btn-primary text-sm disabled:opacity-50">
          {pending ? "Salvando..." : "Salvar"}
        </button>
        <button type="button" onClick={() => { setEditando(false); setErro(null); }} className="btn-outline text-sm">
          Cancelar
        </button>
      </div>
    </form>
  );
}
