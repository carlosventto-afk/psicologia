"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { formatarMoeda } from "@/lib/formatar-moeda";

const ERRO_GENERICO = "Não foi possível enviar agora. Tente de novo.";
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

// Envio das cobranças em aberto por e-mail, de uma vez. O envio é um laço que chama a
// ação de servidor uma cobrança por vez (o provedor tem limite por segundo, e uma
// chamada só para tudo poderia estourar o tempo). Dá para parar no meio.
//   linhas: [{ id, pacientes, valor, email, semEmail: { mensagem, href } | null,
//              whatsapp, enviadoEm, texto }]
export default function EnviarCobrancasLote({ linhas, enviar }) {
  const router = useRouter();
  const [marcadas, setMarcadas] = useState(() => new Set(linhas.filter((l) => l.email && !l.enviadoEm).map((l) => l.id)));
  const [fase, setFase] = useState("lista"); // lista | confirmando | enviando | fim
  const [progresso, setProgresso] = useState({ feitos: 0, total: 0 });
  const [resultados, setResultados] = useState({}); // id -> { ok } | { erro }
  const [parando, setParando] = useState(false);
  const pararRef = useRef(false);

  const comEmail = linhas.filter((l) => l.email);
  const semEmail = linhas.filter((l) => !l.email);
  const jaEnviadas = linhas.filter((l) => l.enviadoEm);
  const ocupado = fase === "enviando";
  const nome = (id) => linhas.find((l) => l.id === id)?.pacientes ?? `Cobrança ${id}`;

  function alternar(id) {
    setMarcadas((atual) => {
      const novo = new Set(atual);
      if (novo.has(id)) novo.delete(id);
      else novo.add(id);
      return novo;
    });
  }

  async function executar(ids) {
    pararRef.current = false;
    setParando(false);
    setFase("enviando");
    setProgresso({ feitos: 0, total: ids.length });
    let feitos = 0;
    for (const id of ids) {
      if (pararRef.current) break;
      let r;
      try {
        r = await enviar(id, null, { atualizar: false });
      } catch {
        r = { error: ERRO_GENERICO };
      }
      const resultado = r?.ok ? { ok: true } : { erro: r?.error ?? ERRO_GENERICO };
      feitos += 1;
      setResultados((atual) => ({ ...atual, [id]: resultado }));
      setProgresso({ feitos, total: ids.length });
      if (resultado.ok) {
        setMarcadas((atual) => {
          const novo = new Set(atual);
          novo.delete(id);
          return novo;
        });
      }
    }
    setFase("fim");
    router.refresh();
  }

  const falhas = Object.entries(resultados).filter(([, r]) => r.erro);
  const enviadas = Object.values(resultados).filter((r) => r.ok).length;
  const ids = linhas.filter((l) => marcadas.has(l.id)).map((l) => l.id);

  return (
    <div className="space-y-4">
      <div data-contagem className="card px-4 py-3 text-sm">
        <p className="font-semibold text-navy">
          {plural(comEmail.length, "cobrança com e-mail", "cobranças com e-mail")}
          {" · "}
          {semEmail.length} sem e-mail
          {" · "}
          {plural(jaEnviadas.length, "já enviada", "já enviadas")}
        </p>
        {semEmail.length > 0 && (
          <p className="mt-1 text-muted">
            Quem está sem e-mail pode receber pelo botão do WhatsApp. Para cadastrar, use o link da linha; o link de
            completar cadastro, na ficha do paciente, deixa o próprio paciente informar o e-mail.
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button
          type="button"
          disabled={ocupado}
          onClick={() => setMarcadas(new Set(comEmail.map((l) => l.id)))}
          className="link disabled:opacity-50"
        >
          Marcar todas com e-mail
        </button>
        <button type="button" disabled={ocupado} onClick={() => setMarcadas(new Set())} className="link disabled:opacity-50">
          Desmarcar todas
        </button>
      </div>

      <ol className="space-y-2">
        {linhas.map((l) => {
          const r = resultados[l.id];
          return (
            <li key={l.id} data-linha-envio className="card space-y-1 px-4 py-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 font-semibold text-navy">
                  <input
                    type="checkbox"
                    checked={marcadas.has(l.id)}
                    disabled={!l.email || ocupado}
                    onChange={() => alternar(l.id)}
                    aria-label={`Marcar ${l.pacientes}`}
                  />
                  <Link href={`/cobrancas/${l.id}`} data-titulo-envio>
                    {l.pacientes}
                  </Link>
                </label>
                <span className="font-semibold text-navy">{formatarMoeda(l.valor)}</span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                {l.email ? (
                  <span data-destinatario>{l.email}</span>
                ) : (
                  <span data-sem-email className="text-muted">
                    {l.semEmail?.mensagem}{" "}
                    {l.semEmail?.href && (
                      <Link href={l.semEmail.href} className="link">
                        Cadastrar e-mail
                      </Link>
                    )}
                  </span>
                )}
                <span data-situacao-envio className={r?.erro ? "text-red-600" : "text-muted"}>
                  {r?.ok && "Enviado agora"}
                  {r?.erro}
                  {!r && l.enviadoEm && `Enviado em ${l.enviadoEm}`}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {l.whatsapp && (
                  <a href={l.whatsapp} target="_blank" rel="noopener noreferrer" data-whatsapp className="link">
                    Abrir no WhatsApp
                  </a>
                )}
                <details>
                  <summary className="cursor-pointer text-muted">Ver mensagem</summary>
                  <p className="mt-1 whitespace-pre-wrap">{l.texto}</p>
                </details>
              </div>
            </li>
          );
        })}
      </ol>

      <div className="card space-y-2 px-4 py-3 text-sm">
        {fase === "lista" || fase === "fim" ? (
          <button
            type="button"
            disabled={ids.length === 0}
            onClick={() => setFase("confirmando")}
            className="btn-primary disabled:opacity-50"
          >
            {ids.length === 0 ? "Nenhuma cobrança marcada" : `Enviar ${plural(ids.length, "e-mail", "e-mails")}`}
          </button>
        ) : null}

        {fase === "confirmando" && (
          <div data-confirmacao className="space-y-2">
            <p className="font-semibold text-navy">
              Enviar {plural(ids.length, "e-mail", "e-mails")} agora? Cada pagador recebe a mensagem de cobrança.
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => executar(ids)} className="btn-primary">
                Confirmar envio
              </button>
              <button type="button" onClick={() => setFase("lista")} className="btn-outline">
                Cancelar
              </button>
            </div>
          </div>
        )}

        {fase === "enviando" && (
          <div className="flex flex-wrap items-center gap-3">
            <p data-andamento role="status" className="font-semibold text-navy">
              Enviando {progresso.feitos} de {progresso.total}
              {parando ? " (parando...)" : ""}
            </p>
            <button
              type="button"
              disabled={parando}
              onClick={() => {
                pararRef.current = true;
                setParando(true);
              }}
              className="btn-outline disabled:opacity-50"
            >
              Parar
            </button>
          </div>
        )}

        {fase === "fim" && (
          <div data-resumo-envio className="space-y-2">
            <p className="font-semibold text-navy">
              {plural(enviadas, "e-mail enviado", "e-mails enviados")}
              {falhas.length > 0 && `, ${plural(falhas.length, "falhou", "falharam")}`}
              {progresso.feitos < progresso.total && `. Parou em ${progresso.feitos} de ${progresso.total}`}.
            </p>
            {falhas.length > 0 && (
              <div className="text-red-600">
                <ul className="list-disc pl-5">
                  {falhas.map(([id, r]) => (
                    <li key={id}>
                      {nome(Number(id))}: {r.erro}
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={() => executar(falhas.map(([id]) => Number(id)))}
                  className="btn-outline mt-2"
                >
                  Tentar de novo as que falharam
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
