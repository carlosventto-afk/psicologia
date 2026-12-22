import Link from "next/link";

// Faixas no alto da tela /receita-saude: ambiente de teste, integração sem configuração, bloqueio do
// emissor e emissor ainda inativo. `estado` vem de estadoDoAcompanhamento (só texto e booleanos): o
// bloqueio é a mensagem em português com a ação corretiva, nunca o payload cru da Rebots.
export default function ReceitaSaudeAvisos({ estado }) {
  return (
    <div className="space-y-3">
      {estado.sandbox && (
        <p
          role="status"
          className="text-sm font-semibold text-yellow-800 bg-yellow-50 border border-yellow-200 rounded-lg px-4 py-2"
        >
          SANDBOX: sem validade fiscal. Os recibos emitidos neste ambiente são de teste, não vão para os pacientes e não
          entram no consumo.
        </p>
      )}

      {!estado.configurado && (
        <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-4 py-2">
          A emissão automática não está configurada neste ambiente. Avise o suporte da PsiAgente.
        </p>
      )}

      {estado.bloqueio && (
        <div role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-4 py-3 space-y-1">
          <p className="font-semibold">Emissão bloqueada{estado.bloqueio.desde ? ` desde ${estado.bloqueio.desde}` : ""}</p>
          <p>{estado.bloqueio.mensagem}</p>
          <p>
            Depois de corrigir, reative o emissor em{" "}
            <Link href="/configuracoes/receita-saude" className="link">
              Configurações do Receita Saúde
            </Link>
            .
          </p>
        </div>
      )}

      {!estado.bloqueio && estado.configurado && !estado.emissorPronto && (
        <p role="status" className="text-sm text-navy bg-white border border-border rounded-lg px-4 py-2">
          O seu emissor ainda não está ativo neste ambiente, então nenhum recibo novo é emitido.{" "}
          <Link href="/configuracoes/receita-saude" className="link">
            Ativar o emissor
          </Link>
          .
        </p>
      )}
    </div>
  );
}
