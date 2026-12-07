"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { linkWhatsApp } from "@/lib/whatsapp-link";

const ERRO_GENERICO = "Não foi possível enviar agora. Tente de novo.";

// Mensagem de cobrança: copiar para colar no WhatsApp, abrir o WhatsApp com o texto
// pronto ou enviar por e-mail. Dá para ajustar antes; o que está na caixa é o que
// sai, e o ajuste não é salvo.
//   para: e-mail de quem paga (ou null); semEmail: { mensagem, href } quando falta;
//   telefone: número já normalizado (ou null); enviar: a ação de servidor;
//   jaEnviado: já existe envio com sucesso (o botão passa a "Enviar de novo").
export default function TextoCobrancaCopiar({
  texto,
  temChavePix,
  cobrancaId,
  para = null,
  semEmail = null,
  telefone = null,
  enviar = null,
  jaEnviado = false,
}) {
  const [valor, setValor] = useState(texto);
  const [resultado, setResultado] = useState(null); // "copiado" | "falhou"
  const [envio, setEnvio] = useState(null); // { ok, para } | { erro }
  const [enviando, iniciarEnvio] = useTransition();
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

  function enviarPorEmail() {
    setEnvio(null);
    iniciarEnvio(async () => {
      try {
        const r = await enviar(cobrancaId, valor);
        setEnvio(r?.ok ? { ok: true, para: r.para } : { erro: r?.error ?? ERRO_GENERICO });
      } catch {
        setEnvio({ erro: ERRO_GENERICO });
      }
    });
  }

  const whatsapp = linkWhatsApp({ telefone, texto: valor });
  const rotuloEnvio = envio?.ok || jaEnviado ? "Enviar de novo" : "Enviar por e-mail";

  return (
    <div data-texto-cobranca className="card space-y-2 p-4 text-sm">
      <h2 className="text-lg font-bold text-navy">Mensagem de cobrança</h2>
      <p className="text-muted">
        Copie e cole na conversa do WhatsApp, abra o WhatsApp com o texto pronto ou envie por e-mail. Se quiser, ajuste
        antes; o ajuste não fica salvo.
      </p>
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
          setEnvio(null);
        }}
        className="field mt-0 w-full resize-none"
      />
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={copiar} className="btn-outline">
          Copiar texto
        </button>
        {whatsapp && (
          <a href={whatsapp} target="_blank" rel="noopener noreferrer" data-whatsapp className="btn-outline">
            Abrir no WhatsApp
          </a>
        )}
      </div>
      <p role="status" className={resultado === "falhou" ? "text-red-600" : "font-semibold text-navy"}>
        {resultado === "copiado" && "Copiado! Agora é só colar na conversa."}
        {resultado === "falhou" &&
          "Não foi possível copiar sozinho. O texto está selecionado: copie pelo teclado ou pelo menu."}
      </p>

      {enviar && (
        <div data-envio-email className="space-y-2 border-t border-border pt-3">
          {para ? (
            <p>
              <span className="font-semibold text-navy">Para:</span> <span data-destinatario>{para}</span>
            </p>
          ) : (
            <p data-sem-email className="text-muted">
              {semEmail?.mensagem ?? "Sem e-mail cadastrado."}{" "}
              {semEmail?.href && (
                <Link href={semEmail.href} className="link">
                  Cadastrar e-mail
                </Link>
              )}
            </p>
          )}
          <button
            type="button"
            onClick={enviarPorEmail}
            disabled={!para || enviando}
            className="btn-primary disabled:opacity-50"
          >
            {enviando ? "Enviando..." : rotuloEnvio}
          </button>
          <p role="status" className={envio?.erro ? "text-red-600" : "font-semibold text-navy"}>
            {envio?.ok && `Enviado para ${envio.para}.`}
            {envio?.erro}
          </p>
        </div>
      )}
    </div>
  );
}
