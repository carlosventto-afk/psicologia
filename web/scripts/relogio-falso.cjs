// Só para testes: faz o processo Node viver em outro instante (AGORA_FALSA, ISO),
// com o tempo continuando a correr. Carregar com: node --require ./scripts/relogio-falso.cjs
const alvo = Date.parse(process.env.AGORA_FALSA ?? "");
if (Number.isFinite(alvo)) {
  const Real = Date;
  const deslocamento = alvo - Real.now();
  const agora = () => Real.now() + deslocamento;
  globalThis.Date = class extends Real {
    // Próprias (e não só herdadas): o Next recria o Date copiando o que é próprio.
    static parse = Real.parse;
    static UTC = Real.UTC;
    constructor(...args) {
      if (args.length === 0) super(agora());
      else super(...args);
    }
    static now() {
      return agora();
    }
  };
}
