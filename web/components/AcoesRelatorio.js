"use client";

export default function AcoesRelatorio({ texto, nomeArquivo }) {
  function baixar() {
    // Marca de UTF-8 e quebras de linha do Windows: sem elas o Bloco de Notas
    // pode trocar os acentos ou juntar as linhas.
    const conteudo = [String.fromCharCode(0xfeff), texto.replaceAll("\n", "\r\n")];
    const url = URL.createObjectURL(new Blob(conteudo, { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = nomeArquivo;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={baixar} className="btn-primary">
        Baixar TXT
      </button>
      <button type="button" onClick={() => window.print()} className="btn-outline">
        Imprimir / salvar PDF
      </button>
    </div>
  );
}
