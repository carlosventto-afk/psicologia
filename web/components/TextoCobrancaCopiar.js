"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

// Mensagem de cobrança pronta para colar no WhatsApp. Dá para ajustar antes de
// copiar; o ajuste não é salvo.
export default function TextoCobrancaCopiar({ texto, temChavePix }) {
  const [valor, setValor] = useState(texto);
  const [resultado, setResultado] = useState(null); // "copiado" | "falhou"
  const campo = useRef(null);

  // O campo cresce com o texto, para a mensagem inteira ser vista antes de copiar.
  // A quebra das linhas muda com a largura (celular girado, janela menor).
  useEffect(() => {
    const el = campo.current;
    const ajustar = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight + 2}px`;
    };
    ajustar();
    window.addEventListener("resize", ajustar);
    return () => window.removeEventListener("resize", ajustar);
  }, [valor]);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(valor);
      setResultado("copiado");
    } catch {
      campo.current.select();
      setResultado("falhou");
    }
  }

  return (
    <div data-texto-cobranca className="card space-y-2 p-4 text-sm">
      <h2 className="text-lg font-bold text-navy">Mensagem de cobrança</h2>
      <p className="text-muted">Copie e cole na conversa do WhatsApp. Se quiser, ajuste antes; o ajuste não fica salvo.</p>
      {!temChavePix && (
        <p className="text-muted">
          <Link href="/configuracoes/conta" className="link">
            Cadastre sua chave PIX
          </Link>{" "}
          para ela entrar sozinha na mensagem.
        </p>
      )}
      <textarea
        ref={campo}
        aria-label="Mensagem para o paciente"
        value={valor}
        onChange={(e) => {
          setValor(e.target.value);
          setResultado(null);
        }}
        className="field mt-0 w-full resize-none"
      />
      <button type="button" onClick={copiar} className="btn-outline">
        Copiar texto
      </button>
      <p role="status" className={resultado === "falhou" ? "text-red-600" : "font-semibold text-navy"}>
        {resultado === "copiado" && "Copiado! Agora é só colar na conversa."}
        {resultado === "falhou" &&
          "Não foi possível copiar sozinho. O texto está selecionado: copie pelo teclado ou pelo menu."}
      </p>
    </div>
  );
}
