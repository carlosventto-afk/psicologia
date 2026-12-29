import { buscarDadosParaExportacao, registrarExportacao } from "@/lib/data/titular";

// Download (JSON) dos dados de um paciente, para atender o pedido do titular
// (LGPD art. 18). A RLS limita ao profissional dono; cada exportacao fica registrada.
export async function GET(request, { params }) {
  const { id } = await params;
  const pacienteId = Number(id);
  if (!Number.isInteger(pacienteId)) return new Response("Paciente inválido.", { status: 400 });

  const dados = await buscarDadosParaExportacao(pacienteId);
  if (!dados) return new Response("Paciente não encontrado.", { status: 404 });

  await registrarExportacao(pacienteId);

  return new Response(JSON.stringify(dados, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="paciente-${pacienteId}-dados.json"`,
      "Cache-Control": "private, no-store",
    },
  });
}
