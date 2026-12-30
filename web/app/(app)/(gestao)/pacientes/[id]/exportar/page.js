import Link from "next/link";
import { notFound } from "next/navigation";
import { buscarDadosParaExportacao, registrarExportacao } from "@/lib/data/titular";

export const metadata = { robots: { index: false, follow: false } };

function Linha({ rotulo, valor }) {
  if (valor === null || valor === undefined || valor === "") return null;
  return (
    <p className="text-sm">
      <span className="font-semibold text-navy">{rotulo}: </span>
      {String(valor)}
    </p>
  );
}

export default async function PaginaExportarPaciente({ params }) {
  const { id } = await params;
  const pacienteId = Number(id);
  if (!Number.isInteger(pacienteId)) notFound();

  const d = await buscarDadosParaExportacao(pacienteId);
  if (!d) notFound();
  await registrarExportacao(pacienteId);

  const p = d.paciente;
  return (
    <div className="space-y-6 max-w-3xl">
      <div className="flex items-center gap-4 print:hidden">
        <Link href={`/pacientes/${pacienteId}`} className="link">Voltar à ficha</Link>
        <Link href={`/pacientes/${pacienteId}/exportar/json`} className="link" prefetch={false}>Baixar JSON</Link>
        <p className="text-sm text-muted">Para salvar em PDF, use Imprimir do navegador.</p>
      </div>

      <h1 className="page-title">Dados do paciente: {p.nome}</h1>
      <p className="text-sm text-muted">Exportado em {new Date(d.exportado_em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</p>

      <section className="space-y-1">
        <h2 className="text-lg font-bold text-navy">Cadastro</h2>
        <Linha rotulo="Nome" valor={p.nome} />
        <Linha rotulo="Apelido" valor={p.apelido} />
        <Linha rotulo="Data de nascimento" valor={p.data_nascimento} />
        <Linha rotulo="Telefone" valor={p.telefone} />
        <Linha rotulo="E-mail" valor={p.email} />
        <Linha rotulo="Endereço" valor={p.endereco} />
        <Linha rotulo="CPF" valor={p.cpf} />
        <Linha rotulo="RG" valor={[p.rg_numero, p.rg_orgao_emissor, p.rg_data_expedicao].filter(Boolean).join(" / ")} />
        <Linha rotulo="Observações" valor={p.observacoes} />
        <Linha rotulo="Responsáveis financeiros" valor={d.responsaveis_financeiros.join(", ")} />
      </section>

      {d.anamnese && (
        <section className="space-y-1">
          <h2 className="text-lg font-bold text-navy">Anamnese</h2>
          {Object.entries(d.anamnese)
            .filter(([k]) => !["id", "paciente", "retornos", "atualizado_em"].includes(k))
            .map(([k, v]) => <Linha key={k} rotulo={k.replaceAll("_", " ")} valor={v} />)}
          {d.anamnese.retornos.map((r) => (
            <div key={r.id} className="border-t border-border pt-1">
              <Linha rotulo="Retorno em" valor={new Date(r.criado_em).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })} />
              <Linha rotulo="Observação" valor={r.observacao} />
            </div>
          ))}
        </section>
      )}

      <section className="space-y-1">
        <h2 className="text-lg font-bold text-navy">Sessões ({d.sessoes.length})</h2>
        {d.sessoes.map((s, i) => (
          <div key={i} className="border-t border-border pt-1">
            <Linha rotulo="Data" valor={`${s.data?.split("-").reverse().join("/")} ${s.horario ?? ""}`} />
            <Linha rotulo="Situação" valor={s.status} />
            <Linha rotulo="Anotações" valor={s.anotacoes} />
          </div>
        ))}
      </section>

      <section className="space-y-1">
        <h2 className="text-lg font-bold text-navy">Financeiro</h2>
        <p className="text-sm">{d.cobrancas.length} cobrança(s), {d.recebimentos.length} recebimento(s), {d.recibos.length} recibo(s). Detalhes completos no arquivo JSON.</p>
      </section>

      <section className="space-y-1">
        <h2 className="text-lg font-bold text-navy">Ciência da Política de Privacidade</h2>
        {d.ciencia_privacidade.length === 0 && <p className="text-sm text-muted">Sem registro.</p>}
        {d.ciencia_privacidade.map((c, i) => (
          <p key={i} className="text-sm">
            {new Date(c.registrado_em).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })} — {c.metodo}, {c.declarante === "responsavel" ? `responsável legal: ${c.nome_declarante}` : "o próprio paciente"} (texto {c.versao_texto})
          </p>
        ))}
      </section>
    </div>
  );
}
