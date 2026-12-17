# Comparativo sem INSS / sem pró-labore — plano

**Spec:** docs/superpowers/specs/2026-12-17-comparativo-sem-inss-prolabore-design.md

1. Cálculo (`web/lib/comparativo/`): `compararCenarios({ faturamento, despesas, comContribuicoes = true })`,
   repassando `comContribuicoes` a `calcularPessoaFisica` e `calcularPessoaJuridica`; `anexoV` em
   `parametros-2026.js`. Testes primeiro.
2. Tela (`web/app/comparativo/`): caixa no resultado e recálculo local.
3. Verificação: testes, lint, build e navegador no preview, sem gravar lead nem enviar e-mail.
