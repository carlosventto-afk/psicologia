import { formatarDataHoraSaoPaulo } from "@/lib/nota-fiscal";
import { errosDaNota, podeBaixarXmlEnviado } from "@/lib/nota-rejeicao";

// Motivo de uma nota rejeitada (ou pendente de resultado incerto) e "Mais detalhes"
// com código, tentativa, data, mensagem original da SEFIN e o XML enviado (só se houver).
// Na pendente o motivo fica dentro dos detalhes: as telas já mostram o aviso amarelo.
// Server component: o abre/fecha é o <details> nativo.
// nota: { id, status, erros, ultimo_erro, tentativas, created_at, xml_dps }
export default function NotaRejeicaoDetalhe({ nota }) {
  if (!nota || (nota.status !== "rejeitada" && nota.status !== "pendente")) return null;
  const erros = errosDaNota(nota);
  const rejeitada = nota.status === "rejeitada";
  if (!rejeitada && erros.length === 0) return null;

  const quando = formatarDataHoraSaoPaulo(nota.created_at);
  const codigos = [...new Set(erros.map((e) => e.codigo).filter(Boolean))];
  const resumo = [
    codigos.length > 0 && `Código: ${codigos.join(", ")}`,
    nota.tentativas != null && `Tentativa ${nota.tentativas}`,
    quando,
  ].filter(Boolean);
  const mensagens = erros.map((e) => e.mensagemSefin).filter(Boolean);

  return (
    <div className="space-y-1">
      {rejeitada &&
        erros.map((e, i) => (
          <div key={i}>
            <p className="text-red-600">{[e.titulo, e.explicacao].filter(Boolean).join(": ")}</p>
            {e.acaoSugerida && <p className="text-muted">O que fazer: {e.acaoSugerida}</p>}
          </div>
        ))}
      <details className="text-xs">
        <summary className="link cursor-pointer">Mais detalhes</summary>
        <div className="mt-1 space-y-1 text-muted">
          {resumo.length > 0 && <p>{resumo.join(" · ")}</p>}
          {!rejeitada &&
            erros.map((e, i) => {
              const motivo = [e.titulo, e.explicacao].filter(Boolean).join(": ");
              return motivo ? <p key={`m${i}`}>{motivo}</p> : null;
            })}
          {mensagens.map((m, i) => (
            <p key={i} className="break-words">
              <span className="font-semibold text-navy">Mensagem da SEFIN:</span> {m}
            </p>
          ))}
          {podeBaixarXmlEnviado(nota) && (
            <p>
              <a href={`/api/notas-fiscais/xml-enviado?id=${nota.id}`} className="link">
                Baixar XML enviado
              </a>
            </p>
          )}
        </div>
      </details>
    </div>
  );
}
