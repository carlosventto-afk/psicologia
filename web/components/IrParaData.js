"use client";

import { useRef } from "react";
import { useRouter } from "next/navigation";

// Salto direto para uma data da Agenda. Escolher no calendário navega na hora.
// Digitando, o campo passa por datas intermediárias (dia "1" antes de "15", ano
// "0002" antes de "2027"), então só navega com Enter ou ao sair do campo.
export default function IrParaData({ visao, data }) {
  const router = useRouter();
  const digitando = useRef(false);

  function ir(valor) {
    digitando.current = false;
    // Campo apagado ou ano incompleto não é uma data pretendida.
    if (valor >= "2000-01-01" && valor !== data) router.push(`/agenda?visao=${visao}&data=${valor}`);
  }

  return (
    <label className="flex items-center gap-2 text-sm text-muted">
      Ir para
      <input
        type="date"
        defaultValue={data}
        onKeyDown={(e) => {
          if (e.key === "Enter") ir(e.currentTarget.value);
          else digitando.current = true;
        }}
        onPointerDown={() => {
          digitando.current = false;
        }}
        onChange={(e) => {
          if (!digitando.current) ir(e.target.value);
        }}
        onBlur={(e) => {
          if (digitando.current) ir(e.currentTarget.value);
        }}
        className="field mt-0 w-auto py-1.5"
      />
    </label>
  );
}
