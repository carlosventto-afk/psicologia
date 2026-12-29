"use client";

import { useActionState, useState } from "react";
import { enviarPropostaCompletarCadastro } from "@/lib/actions/completar-cadastro";
import { CAMPOS_COMPLETAR_CADASTRO, CAMPOS_ANAMNESE_PACIENTE } from "@/lib/completar-cadastro-campos";

const estadoInicial = {};

function BlocoCiencia() {
  const [responsavel, setResponsavel] = useState(false);
  return (
    <fieldset className="space-y-3 rounded border border-border p-3">
      <legend className="px-1 text-sm font-semibold text-navy">Privacidade</legend>
      <p className="text-sm text-muted">
        Seus dados cadastrais e do atendimento ficam guardados no PsiAgente, sob responsabilidade
        do seu profissional. Veja como são tratados na{" "}
        <a href="/privacidade" target="_blank" rel="noopener noreferrer" className="link">
          Política de Privacidade
        </a>.
      </p>
      <div className="space-y-1 text-sm">
        <label className="flex items-center gap-2">
          <input type="radio" name="declarante" value="proprio" checked={!responsavel} onChange={() => setResponsavel(false)} />
          Estou preenchendo por mim mesmo(a)
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="declarante" value="responsavel" checked={responsavel} onChange={() => setResponsavel(true)} />
          Estou preenchendo como responsável legal do paciente
        </label>
      </div>
      {responsavel && (
        <div>
          <label htmlFor="nome_declarante" className="block text-sm font-semibold text-navy">Nome do responsável legal</label>
          <input id="nome_declarante" name="nome_declarante" type="text" required className="field" />
        </div>
      )}
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="ciente" required className="mt-1" />
        <span>Li e estou ciente da Política de Privacidade.</span>
      </label>
    </fieldset>
  );
}

export default function CompletarCadastroForm({ token, dados }) {
  const acaoComToken = enviarPropostaCompletarCadastro.bind(null, token);
  const [state, formAction, pending] = useActionState(acaoComToken, estadoInicial);

  if (state?.enviado) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center px-4 py-10 text-center">
        <img src="/logo.svg" alt="PsiAgente" className="h-10 w-auto mb-6" />
        <div className="card p-8 max-w-sm space-y-2">
          <h1 className="page-title">Recebemos suas informações</h1>
          <p className="text-sm text-muted">
            O profissional vai revisar antes de atualizar seu cadastro.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center px-4 py-10">
      <img src="/logo.svg" alt="PsiAgente" className="h-10 w-auto mb-6" />
      <form action={formAction} className="w-full max-w-sm card p-8 space-y-4">
        <h1 className="page-title">Olá, {dados.nome}</h1>
        <p className="text-sm text-muted">Confira e atualize suas informações de contato.</p>

        {CAMPOS_COMPLETAR_CADASTRO.map(({ chave, rotulo, tipo }) => (
          <div key={chave}>
            <label htmlFor={chave} className="block text-sm font-semibold text-navy">
              {rotulo}
            </label>
            <input
              id={chave}
              name={chave}
              type={tipo}
              defaultValue={dados[chave] ?? ""}
              className="field"
            />
          </div>
        ))}

        <hr className="border-border" />
        <p className="text-sm text-muted">
          Responda o que souber — seu profissional vai revisar antes de salvar.
        </p>

        {CAMPOS_ANAMNESE_PACIENTE.map(({ chave, rotulo }) => (
          <div key={chave}>
            <label htmlFor={chave} className="block text-sm font-semibold text-navy">
              {rotulo}
            </label>
            <textarea
              id={chave}
              name={chave}
              rows={2}
              defaultValue={dados[chave] ?? ""}
              className="field"
            />
          </div>
        ))}

        <BlocoCiencia />

        {state?.error && <p className="text-sm text-red-600">{state.error}</p>}

        <button type="submit" disabled={pending} className="btn-primary w-full disabled:opacity-50">
          {pending ? "Enviando..." : "Enviar atualização"}
        </button>
      </form>
    </div>
  );
}
