import Link from "next/link";
import { notFound } from "next/navigation";
import { buscarCobranca, listarEnviosDaCobranca } from "@/lib/data/cobrancas";
import { enviarCobrancaPorEmail } from "@/lib/actions/cobrancas";
import {
  caminhoParaCadastrarContato,
  dataHoraBrasilia,
  destinatarioDaCobranca,
  mensagemSemDestinatario,
  telefoneDeQuemPaga,
} from "@/lib/cobranca-envio";
import { listarContas } from "@/lib/data/contas";
import { formatarMoeda } from "@/lib/formatar-moeda";
import ReceberCobrancaForm from "@/components/ReceberCobrancaForm";
import CancelarCobrancaBotao from "@/components/CancelarCobrancaBotao";
import NotaCobrancaStatus from "@/components/NotaCobrancaStatus";
import EmitirNotaCobrancaBotao from "@/components/EmitirNotaCobrancaBotao";
import TextoCobrancaCopiar from "@/components/TextoCobrancaCopiar";
import { hojeSaoPaulo, textoDeCobranca } from "@/lib/cobranca";
import { rotuloBotaoNota } from "@/lib/nota-fiscal";
import { competenciaPadraoDaCobranca } from "@/lib/data/competencia-nota-cobranca";
import AlterarDocumentoSelect from "@/components/AlterarDocumentoSelect";
import EditarRecebimentoForm from "@/components/EditarRecebimentoForm";
import SituacaoCobrancaBadge, { ROTULOS_DOCUMENTO, dataBR } from "@/components/SituacaoCobrancaBadge";

export default async function PaginaCobranca({ params }) {
  const { id } = await params;
  const cobrancaId = Number(id);
  if (!Number.isInteger(cobrancaId) || cobrancaId <= 0) notFound();

  const cobranca = await buscarCobranca(cobrancaId);
  if (!cobranca) notFound();

  const aberta = cobranca.situacao === "aberta";
  const recebida = cobranca.situacao === "recebida";
  const rec = cobranca.recebimento;
  const rotuloNota = rotuloBotaoNota({
    situacao: cobranca.situacao,
    tipoDocumento: cobranca.tipo_documento,
    notas: cobranca.notas,
  });
  const competenciaPadrao = rotuloNota ? ((await competenciaPadraoDaCobranca(cobrancaId)) ?? "") : "";
  // Contas sao necessarias no form (aberta) e para exibir o nome (recebida).
  let contas = [];
  if (aberta) {
    contas = await listarContas();
  } else if (recebida && rec) {
    try {
      contas = await listarContas();
    } catch {
      // Sem a lista, o nome da conta aparece como "—".
    }
  }
  const nomeConta = rec ? contas.find((c) => c.id === rec.conta)?.nome : null;
  // Só a cobrança aberta é para enviar: recebida ou cancelada não se cobra.
  const mensagem =
    aberta && cobranca.sessoes.length > 0 ? textoDeCobranca(cobranca, { chavePix: cobranca.chavePix }) : null;

  // Envio: para quem vai, o telefone do WhatsApp e o historico. Sem a tabela de
  // envios (ou com erro de leitura) a tela segue, so sem historico.
  const destino = destinatarioDaCobranca(cobranca);
  let envios = [];
  try {
    envios = await listarEnviosDaCobranca(cobrancaId);
  } catch {
    // A cobranca continua utilizavel sem o historico.
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/cobrancas" className="link text-sm">
            ← Cobranças
          </Link>
          <h1 className="page-title">Cobrança — {cobranca.nomes_pacientes.join(" + ")}</h1>
        </div>
        <SituacaoCobrancaBadge situacao={cobranca.situacao} />
      </div>

      <div className="card space-y-1 p-4 text-sm">
        <p>
          <span className="font-semibold text-navy">Valor total:</span> {formatarMoeda(cobranca.valor_total)}
        </p>
        {aberta || recebida ? (
          <AlterarDocumentoSelect cobrancaId={cobranca.id} valorAtual={cobranca.tipo_documento} />
        ) : (
          <p>
            <span className="font-semibold text-navy">Documento:</span>{" "}
            {ROTULOS_DOCUMENTO[cobranca.tipo_documento] ?? cobranca.tipo_documento}
          </p>
        )}
        {cobranca.ResponsavelFinanceiro && (
          <p>
            <span className="font-semibold text-navy">Responsável financeiro:</span>{" "}
            {cobranca.ResponsavelFinanceiro.nome}
          </p>
        )}
      </div>

      <div>
        <h2 className="text-lg font-bold text-navy mb-2">Sessões incluídas</h2>
        {cobranca.sessoes.length === 0 ? (
          <p className="empty-state">Nenhuma sessão vinculada.</p>
        ) : (
          <div className="space-y-2">
            {cobranca.sessoes.map((s) => (
              <div key={s.id} className="card flex items-center justify-between px-4 py-2 text-sm">
                <span className="flex items-center gap-2 text-navy">
                  <span>
                    {dataBR(s.data)}
                    {s.horario ? ` às ${String(s.horario).slice(0, 5)}` : ""}
                  </span>
                  {cobranca.nomes_pacientes.length > 1 && s.pacienteNome && (
                    <span className="text-muted">{s.pacienteNome}</span>
                  )}
                  {s.documentada && (
                    <span className="rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-semibold text-green-800">
                      Documentada
                    </span>
                  )}
                </span>
                <span className="font-semibold text-navy">{formatarMoeda(s.valor)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {mensagem && (
        <TextoCobrancaCopiar
          key={mensagem}
          texto={mensagem}
          temChavePix={Boolean(cobranca.chavePix)}
          cobrancaId={cobranca.id}
          para={destino.email}
          semEmail={
            destino.email
              ? null
              : { mensagem: mensagemSemDestinatario(destino.motivo), href: caminhoParaCadastrarContato(cobranca) }
          }
          telefone={telefoneDeQuemPaga(cobranca)}
          enviar={enviarCobrancaPorEmail}
          jaEnviado={envios.some((e) => e.situacao === "enviado")}
        />
      )}

      {envios.length > 0 && (
        <div data-historico-envios className="card space-y-1 p-4 text-sm">
          <h2 className="text-lg font-bold text-navy">Envios por e-mail</h2>
          <ul className="divide-y divide-border">
            {envios.map((e) => (
              <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-2 py-1">
                <span>
                  {dataHoraBrasilia(e.created_at)} · {e.destinatario}
                </span>
                <span className={e.situacao === "enviado" ? "font-semibold text-navy" : "text-red-600"}>
                  {e.situacao === "enviado" ? "Enviado" : `Falhou${e.erro ? `: ${e.erro}` : ""}`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {recebida && (
        <div className="card space-y-1 p-4 text-sm">
          <h2 className="text-lg font-bold text-navy mb-1">Pagamento</h2>
          {rec ? (
            <>
              <p>
                <span className="font-semibold text-navy">Data:</span> {dataBR(rec.data_recebimento)}
              </p>
              <p>
                <span className="font-semibold text-navy">Conta:</span> {nomeConta ?? "—"}
              </p>
              <p>
                <span className="font-semibold text-navy">Forma:</span> {rec.forma_pagamento}
              </p>
            </>
          ) : (
            <p className="text-muted">Recebida em {dataBR(cobranca.recebida_em)}.</p>
          )}
          {cobranca.tipo_documento === "recibo" && (
            <Link href="/recibos" className="link inline-block pt-1">
              Ver recibos
            </Link>
          )}
          {cobranca.tipo_documento === "nota_fiscal" && (
            <Link href="/notas-fiscais" className="link inline-block pt-1">
              Ver notas fiscais
            </Link>
          )}
          {rec && contas.length > 0 && (
            <EditarRecebimentoForm cobrancaId={cobranca.id} recebimento={rec} contas={contas} />
          )}
        </div>
      )}

      {cobranca.tipo_documento === "nota_fiscal" && (recebida || cobranca.notas.length > 0) && (
        <div className="space-y-3">
          <NotaCobrancaStatus notas={cobranca.notas} />
          {recebida && !cobranca.notas.some((n) => n.status === "pendente" || n.status === "autorizada") && cobranca.nota_pendencia && (
            <p className="text-sm text-yellow-700">
              Nota pendente: {cobranca.nota_pendencia}
              {cobranca.responsavel_financeiro && (
                <>
                  {" "}
                  <Link href={`/responsaveis-financeiros/${cobranca.responsavel_financeiro}/editar`} className="link">
                    Editar o responsável financeiro
                  </Link>
                </>
              )}
            </p>
          )}
          {rotuloNota && (
            <EmitirNotaCobrancaBotao
              key={`${cobranca.id}-${rotuloNota}-${competenciaPadrao}`}
              cobrancaId={cobranca.id}
              rotulo={rotuloNota}
              competenciaPadrao={competenciaPadrao}
              hoje={hojeSaoPaulo()}
            />
          )}
        </div>
      )}

      {aberta && (
        <div className="space-y-4">
          <h2 className="text-lg font-bold text-navy">Receber cobrança</h2>
          <ReceberCobrancaForm cobrancaId={cobranca.id} contas={contas} hoje={hojeSaoPaulo()} />
          <CancelarCobrancaBotao cobrancaId={cobranca.id} />
        </div>
      )}
    </div>
  );
}
