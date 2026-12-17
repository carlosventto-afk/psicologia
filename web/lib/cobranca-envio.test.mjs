import test from "node:test";
import assert from "node:assert/strict";
import {
  LIMITE_TEXTO,
  SEGUNDOS_ENTRE_ENVIOS,
  emailValido,
  destinatarioDaCobranca,
  telefoneDeQuemPaga,
  mensagemSemDestinatario,
  validarTextoDoEnvio,
  nomeParaRemetente,
  remetenteDaCobranca,
  assuntoDaCobranca,
  montarEmailDaCobranca,
  bloqueioDoEnvio,
  mensagemErroDoProvedor,
  dataHoraBrasilia,
  montarCobrancaParaEnvio,
  caminhoParaCadastrarContato,
} from "./cobranca-envio.js";
import { linkWhatsApp } from "./whatsapp-link.js";

// Dados fictícios: o repositório é público.
const cobranca = (extra = {}) => ({
  paciente: { id: 7, email: "pac@example.invalid", telefone: "(11) 98888-7777" },
  nomes_pacientes: ["Paciente Teste"],
  ResponsavelFinanceiro: { email: "resp@example.invalid", telefone: "(11) 97777-6666", paciente_vinculado: null },
  ...extra,
});
const semContatoDoResponsavel = (vinculado) => ({
  email: null,
  telefone: null,
  paciente_vinculado: vinculado,
});

test("limites do envio", () => {
  assert.equal(LIMITE_TEXTO, 3000);
  assert.equal(SEGUNDOS_ENTRE_ENVIOS, 60);
});

test("emailValido aceita endereço comum e recusa o que não é endereço", () => {
  assert.equal(emailValido("resp@example.invalid"), true);
  assert.equal(emailValido("  resp@example.invalid  "), true);
  for (const ruim of ["sem arroba", "a@b", "a@@b.com", "a b@c.com", "<a@b.com>", "a@b.com,c@d.com", "", null, undefined]) {
    assert.equal(emailValido(ruim), false, String(ruim));
  }
});

test("destinatário: o e-mail do responsável tem prioridade", () => {
  assert.deepEqual(destinatarioDaCobranca(cobranca()), { email: "resp@example.invalid", motivo: "ok" });
});

test("destinatário: aparado e sem espaços nas pontas", () => {
  const c = cobranca({ ResponsavelFinanceiro: { email: "  resp@example.invalid ", paciente_vinculado: null } });
  assert.equal(destinatarioDaCobranca(c).email, "resp@example.invalid");
});

test("destinatário: o próprio paciente paga e só ele tem e-mail", () => {
  const c = cobranca({ ResponsavelFinanceiro: semContatoDoResponsavel(7) });
  assert.deepEqual(destinatarioDaCobranca(c), { email: "pac@example.invalid", motivo: "ok" });
});

test("destinatário: outra pessoa paga e não tem e-mail, mesmo com o paciente tendo (privacidade)", () => {
  const c = cobranca({ ResponsavelFinanceiro: semContatoDoResponsavel(null) });
  assert.deepEqual(destinatarioDaCobranca(c), { email: null, motivo: "sem_email" });
  const outroPaciente = cobranca({ ResponsavelFinanceiro: semContatoDoResponsavel(99) });
  assert.equal(destinatarioDaCobranca(outroPaciente).motivo, "sem_email");
});

test("destinatário: cobrança conjunta não usa o e-mail do paciente", () => {
  const c = cobranca({
    nomes_pacientes: ["Paciente Teste", "Outro Paciente"],
    ResponsavelFinanceiro: semContatoDoResponsavel(7),
  });
  assert.equal(destinatarioDaCobranca(c).motivo, "sem_email");
});

test("destinatário: e-mail cadastrado que não parece e-mail", () => {
  const c = cobranca({ ResponsavelFinanceiro: { email: "sem arroba", paciente_vinculado: null } });
  assert.deepEqual(destinatarioDaCobranca(c), { email: null, motivo: "email_invalido" });
});

test("caminhoParaCadastrarContato leva ao cadastro de quem paga", () => {
  const proprio = cobranca({ ResponsavelFinanceiro: { id: 3, ...semContatoDoResponsavel(7) } });
  assert.equal(caminhoParaCadastrarContato(proprio), "/pacientes/7/editar");
  const outra = cobranca({ ResponsavelFinanceiro: { id: 3, ...semContatoDoResponsavel(null) } });
  assert.equal(caminhoParaCadastrarContato(outra), "/responsaveis-financeiros/3/editar");
  const conjunta = cobranca({
    nomes_pacientes: ["Paciente Teste", "Outro Paciente"],
    ResponsavelFinanceiro: { id: 3, ...semContatoDoResponsavel(7) },
  });
  assert.equal(caminhoParaCadastrarContato(conjunta), "/responsaveis-financeiros/3/editar");
  assert.equal(caminhoParaCadastrarContato(cobranca({ ResponsavelFinanceiro: null })), null);
});

test("mensagemSemDestinatario", () => {
  assert.equal(mensagemSemDestinatario("sem_email"), "Sem e-mail cadastrado.");
  assert.equal(mensagemSemDestinatario("email_invalido"), "O e-mail cadastrado parece inválido.");
});

test("telefone de quem paga segue a mesma regra do e-mail e vem com o 55", () => {
  assert.equal(telefoneDeQuemPaga(cobranca()), "5511977776666");
  const proprio = cobranca({ ResponsavelFinanceiro: semContatoDoResponsavel(7) });
  assert.equal(telefoneDeQuemPaga(proprio), "5511988887777");
  const outra = cobranca({ ResponsavelFinanceiro: semContatoDoResponsavel(null) });
  assert.equal(telefoneDeQuemPaga(outra), null);
  const invalido = cobranca({ ResponsavelFinanceiro: { telefone: "123", paciente_vinculado: null } });
  assert.equal(telefoneDeQuemPaga(invalido), null);
});

test("linkWhatsApp codifica o texto e some sem telefone", () => {
  assert.equal(
    linkWhatsApp({ telefone: "5511999990000", texto: "Olá & tchau" }),
    "https://wa.me/5511999990000?text=Ol%C3%A1%20%26%20tchau",
  );
  assert.equal(linkWhatsApp({ telefone: null, texto: "oi" }), null);
  assert.equal(linkWhatsApp({ telefone: "", texto: "oi" }), null);
});

test("validarTextoDoEnvio", () => {
  assert.deepEqual(validarTextoDoEnvio("  Olá\r\nTudo bem?  "), { ok: true, texto: "Olá\nTudo bem?" });
  assert.deepEqual(validarTextoDoEnvio("   "), { ok: false, erro: "Escreva a mensagem antes de enviar." });
  assert.deepEqual(validarTextoDoEnvio(undefined), { ok: false, erro: "Escreva a mensagem antes de enviar." });
  assert.equal(validarTextoDoEnvio("a".repeat(3000)).ok, true);
  assert.deepEqual(validarTextoDoEnvio("a".repeat(3001)), { ok: false, erro: "A mensagem passa de 3000 caracteres." });
});

test("nomeParaRemetente tira o que quebra ou injeta cabeçalho", () => {
  assert.equal(nomeParaRemetente('Marina "Exemplo" <x>,\nSilva;'), "Marina Exemplo x Silva");
  assert.equal(nomeParaRemetente("  Ana\r\nBcc: alguem@example.invalid "), "Ana Bcc: alguem@example.invalid");
  assert.equal(nomeParaRemetente("a".repeat(100)).length, 60);
  assert.equal(nomeParaRemetente(null), "");
});

test("remetente e assunto", () => {
  assert.equal(remetenteDaCobranca("Marina Exemplo"), '"Marina Exemplo via PsiAgente" <no-reply@psiagente.com.br>');
  assert.equal(remetenteDaCobranca(""), '"PsiAgente" <no-reply@psiagente.com.br>');
  assert.equal(remetenteDaCobranca('A"B'), '"AB via PsiAgente" <no-reply@psiagente.com.br>');
  assert.equal(assuntoDaCobranca("Marina Exemplo"), "Pagamento em aberto - Marina Exemplo");
  assert.equal(assuntoDaCobranca(""), "Pagamento em aberto");
  assert.equal(assuntoDaCobranca("Ana\r\nBcc: x"), "Pagamento em aberto - Ana Bcc: x");
});

test("e-mail: escapa o HTML, mantém linhas e negrito, e tem rodapé", () => {
  const { html, text } = montarEmailDaCobranca({
    texto: "Olá <script>x</script> & cia\n*Total: R$ 10,00*",
    nomeProfissional: "Marina Exemplo",
  });
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&amp; cia"));
  assert.ok(html.includes("<br>"));
  assert.ok(html.includes("<strong>Total: R$ 10,00</strong>"));
  const rodape = "Mensagem enviada por Marina Exemplo pelo PsiAgente. Para falar com o profissional, responda este e-mail.";
  assert.ok(html.includes(rodape));
  assert.ok(!text.includes("*"));
  assert.ok(text.includes("Total: R$ 10,00"));
  assert.ok(text.endsWith(rodape));
});

test("e-mail: asterisco solto não vira negrito e o rodapé funciona sem nome", () => {
  const { html, text } = montarEmailDaCobranca({ texto: "5 * 3 * 2", nomeProfissional: "" });
  assert.ok(!html.includes("<strong>"));
  assert.ok(text.startsWith("5 * 3 * 2"));
  assert.ok(text.endsWith("Mensagem enviada pelo PsiAgente. Para falar com o profissional, responda este e-mail."));
});

const agora = new Date("2026-12-07T15:00:00Z");
const aberta = (extra = {}) => ({ owner: "u1", situacao: "aberta", sessoes: [{ id: 1 }], ...extra });
const antes = (segundos) => new Date(agora.getTime() - segundos * 1000).toISOString();

test("bloqueioDoEnvio libera a cobrança aberta, do dono, sem envio recente", () => {
  assert.equal(bloqueioDoEnvio({ cobranca: aberta(), usuarioId: "u1", envios: [], agora }), null);
});

test("bloqueioDoEnvio recusa outro dono, cobrança não aberta e sem sessão", () => {
  assert.equal(
    bloqueioDoEnvio({ cobranca: aberta({ owner: "u2" }), usuarioId: "u1", envios: [], agora }),
    "Esta cobrança não é sua.",
  );
  for (const situacao of ["recebida", "cancelada"]) {
    assert.equal(
      bloqueioDoEnvio({ cobranca: aberta({ situacao }), usuarioId: "u1", envios: [], agora }),
      "Só cobranças em aberto podem ser enviadas.",
    );
  }
  assert.equal(
    bloqueioDoEnvio({ cobranca: aberta({ sessoes: [] }), usuarioId: "u1", envios: [], agora }),
    "A cobrança não tem sessões ativas.",
  );
});

test("bloqueioDoEnvio: trava de 60 segundos só depois de envio com sucesso", () => {
  const recente = "Esta cobrança acabou de ser enviada. Aguarde um minuto para enviar de novo.";
  const com = (situacao, segundos) => [{ situacao, created_at: antes(segundos) }];
  assert.equal(bloqueioDoEnvio({ cobranca: aberta(), usuarioId: "u1", envios: com("enviado", 30), agora }), recente);
  assert.equal(bloqueioDoEnvio({ cobranca: aberta(), usuarioId: "u1", envios: com("falhou", 30), agora }), null);
  assert.equal(bloqueioDoEnvio({ cobranca: aberta(), usuarioId: "u1", envios: com("enviado", 61), agora }), null);
});

test("mensagemErroDoProvedor", () => {
  assert.equal(mensagemErroDoProvedor({ status: 422 }), "O provedor recusou o endereço ou a mensagem.");
  assert.equal(mensagemErroDoProvedor({ status: 400 }), "O provedor recusou o endereço ou a mensagem.");
  assert.equal(mensagemErroDoProvedor({ status: 429 }), "Muitos envios seguidos. Tente de novo em instantes.");
  assert.equal(mensagemErroDoProvedor({ status: 401 }), "O envio de e-mail não está configurado.");
  assert.equal(mensagemErroDoProvedor({ status: 403 }), "O envio de e-mail não está configurado.");
  assert.equal(mensagemErroDoProvedor({ status: 500 }), "Não foi possível enviar agora. Tente de novo.");
  assert.equal(mensagemErroDoProvedor({ status: null }), "Não foi possível enviar agora. Tente de novo.");
});

const sessaoDaLinha = (ativa, valor, data, horario) => ({
  ativa,
  valor,
  Sessao: { data, horario, paciente: 7, Paciente: { nome: "Paciente Teste" } },
});

test("montarCobrancaParaEnvio traz contatos, só as sessões ativas em ordem, e os envios", () => {
  const linha = {
    id: "5",
    owner: "u1",
    paciente: "7",
    valor_total: "250.5",
    periodo_referencia: "2026-10-01",
    Paciente: { nome: "Paciente Teste", email: "pac@example.invalid", telefone: "11988887777" },
    ResponsavelFinanceiro: { id: 3, nome: "Responsavel Teste", email: "resp@example.invalid", telefone: null, paciente_vinculado: null },
    CobrancaSessao: [
      sessaoDaLinha(true, "150.5", "2026-10-12", "10:00:00"),
      sessaoDaLinha(false, "99", "2026-10-01", "09:00:00"),
      sessaoDaLinha(true, "100", "2026-10-05", "10:00:00"),
    ],
    CobrancaEnvio: [{ situacao: "enviado", created_at: "2026-12-07T15:00:00Z", destinatario: "resp@example.invalid" }],
  };
  const c = montarCobrancaParaEnvio(linha, "pix@example.invalid");
  assert.equal(c.id, 5);
  assert.equal(c.owner, "u1");
  assert.deepEqual(c.paciente, { id: 7, email: "pac@example.invalid", telefone: "11988887777" });
  assert.equal(c.chavePix, "pix@example.invalid");
  assert.equal(c.valor_total, 250.5);
  assert.deepEqual(c.nomes_pacientes, ["Paciente Teste"]);
  assert.deepEqual(c.sessoes.map((s) => s.data), ["2026-10-05", "2026-10-12"]);
  assert.equal(c.ResponsavelFinanceiro.id, 3);
  assert.deepEqual(c.envios, [{ situacao: "enviado", created_at: "2026-12-07T15:00:00Z", destinatario: "resp@example.invalid" }]);
  assert.deepEqual(destinatarioDaCobranca(c), { email: "resp@example.invalid", motivo: "ok" });
  assert.deepEqual(montarCobrancaParaEnvio({ ...linha, CobrancaEnvio: undefined }).envios, []);
});

test("dataHoraBrasilia usa o fuso de Brasília", () => {
  assert.equal(dataHoraBrasilia("2026-12-07T02:30:00Z"), "06/12/2026 23:30");
  assert.equal(dataHoraBrasilia("2026-12-07T15:05:00Z"), "07/12/2026 12:05");
  assert.equal(dataHoraBrasilia(null), "");
});

test("quem paga também é paciente: contato vem da ficha dele, inclusive na cobrança conjunta", () => {
  const conjunta = {
    paciente: { id: 2, email: "filho@example.com", telefone: "11999990002" },
    nomes_pacientes: ["Mãe Exemplo", "Filho Exemplo"],
    ResponsavelFinanceiro: {
      id: 3, email: null, telefone: null, paciente_vinculado: 1,
      Paciente: { email: "mae@example.com", telefone: "11999990001" },
    },
  };
  assert.equal(destinatarioDaCobranca(conjunta).email, "mae@example.com");
  assert.match(telefoneDeQuemPaga(conjunta), /999990001$/);
  conjunta.ResponsavelFinanceiro.Paciente = { email: null, telefone: null };
  assert.equal(destinatarioDaCobranca(conjunta).email, null);
  assert.equal(telefoneDeQuemPaga(conjunta), null);
});
