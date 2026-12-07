import Link from "next/link";
import { listarCobrancasParaEnvio } from "@/lib/data/cobrancas";
import { listarPacientesParaSelect } from "@/lib/data/pacientes";
import { enviarCobrancaPorEmail } from "@/lib/actions/cobrancas";
import { listarNomes, mesFiltroValido, rotuloMes, textoDeCobranca } from "@/lib/cobranca";
import {
  caminhoParaCadastrarContato,
  dataHoraBrasilia,
  destinatarioDaCobranca,
  mensagemSemDestinatario,
  telefoneDeQuemPaga,
} from "@/lib/cobranca-envio";
import { linkWhatsApp } from "@/lib/whatsapp-link";
import EnviarCobrancasLote from "@/components/EnviarCobrancasLote";

export default async function PaginaEnviarCobrancas({ searchParams }) {
  const { paciente = "", mes = "" } = await searchParams;
  const pacienteId = Number(paciente) || null;
  const mesValido = mesFiltroValido(mes);

  const [cobrancas, pacientes] = await Promise.all([
    listarCobrancasParaEnvio({ pacienteId: pacienteId ?? undefined, periodo: mesValido ?? undefined }),
    pacienteId ? listarPacientesParaSelect(null, pacienteId) : [],
  ]);

  const linhas = cobrancas
    .map((c) => {
      const destino = destinatarioDaCobranca(c);
      const texto = textoDeCobranca(c, { chavePix: c.chavePix });
      const ultimoEnvio = c.envios
        .filter((e) => e.situacao === "enviado")
        .map((e) => e.created_at)
        .sort()
        .pop();
      return {
        id: c.id,
        pacientes: listarNomes(c.nomes_pacientes) || "Paciente",
        valor: c.valor_total,
        email: destino.email,
        semEmail: destino.email
          ? null
          : { mensagem: mensagemSemDestinatario(destino.motivo), href: caminhoParaCadastrarContato(c) },
        whatsapp: linkWhatsApp({ telefone: telefoneDeQuemPaga(c), texto }),
        enviadoEm: ultimoEnvio ? dataHoraBrasilia(ultimoEnvio) : null,
        texto,
      };
    })
    .sort((a, b) => a.pacientes.localeCompare(b.pacientes, "pt-BR") || a.id - b.id);

  const periodo = mesValido
    ? rotuloMes({ ano: Number(mesValido.slice(0, 4)), mes: Number(mesValido.slice(5)) })
    : "Todos os meses";
  const nomePaciente = pacientes.find((p) => Number(p.id) === pacienteId)?.nome ?? null;

  const filtros = new URLSearchParams();
  if (mesValido) filtros.set("mes", mesValido);
  if (pacienteId) filtros.set("paciente", String(pacienteId));
  const voltar = `/cobrancas${filtros.size ? `?${filtros}` : ""}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="page-title">Enviar cobranças por e-mail</h1>
        <Link href={voltar} className="link text-sm">
          Voltar para Cobranças
        </Link>
      </div>

      <p className="text-sm text-muted">{[periodo, nomePaciente].filter(Boolean).join(" · ")}</p>

      {linhas.length === 0 ? (
        <p className="empty-state">
          Nenhuma cobrança em aberto com esses filtros. Só entram cobranças já geradas e ainda não recebidas.
        </p>
      ) : (
        <EnviarCobrancasLote key={linhas.map((l) => l.id).join(",")} linhas={linhas} enviar={enviarCobrancaPorEmail} />
      )}
    </div>
  );
}
