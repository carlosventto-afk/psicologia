import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { listarSessoesDeHojeEmDiante } from "@/lib/data/sessoes";
import { agruparConflitos } from "@/lib/agenda-conflitos";

export function BotaoConflitos({ quantidade = 0 }) {
  return (
    <Link href="/agenda/conflitos" className="btn-outline gap-2">
      Conflitos
      {quantidade > 0 && (
        <span className="rounded-full bg-red-600 px-1.5 text-xs text-white tabular-nums">{quantidade}</span>
      )}
    </Link>
  );
}

// A contagem lê todas as sessões de hoje em diante: por isso a Agenda a carrega
// em Suspense, depois do resto. É a mesma quantidade de quadros da página de
// conflitos. Se a contagem falhar, o botão continua funcionando sem o número.
export default async function BotaoConflitosComContagem() {
  let quantidade = 0;
  try {
    quantidade = agruparConflitos(await listarSessoesDeHojeEmDiante()).length;
  } catch (erro) {
    unstable_rethrow(erro);
    console.error("Não foi possível contar os conflitos da agenda.", erro);
  }
  return <BotaoConflitos quantidade={quantidade} />;
}
