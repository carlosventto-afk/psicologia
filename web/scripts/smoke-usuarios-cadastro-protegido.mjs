// Smoke: pela API pública, uma conta recém-criada NÃO consegue se cadastrar como
// admin nem com plano pago, e o cadastro normal (o mesmo do site) continua
// funcionando. Mexe em produção: cria uma conta descartável e a apaga no fim.
//
//   node --env-file=.env.local scripts/smoke-usuarios-cadastro-protegido.mjs
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const semSessao = { auth: { persistSession: false } };
const URL_SUPABASE = process.env.NEXT_PUBLIC_SUPABASE_URL;
const admin = createClient(URL_SUPABASE, process.env.SUPABASE_SERVICE_ROLE_KEY, semSessao);

const suf = `${Date.now()}`;
const email = `smoke-cadastro-${suf}@example.invalid`;
const senha = crypto.randomBytes(18).toString("base64url");
const contato = () => Number(`9${suf.slice(-6)}${Math.floor(Math.random() * 9000 + 1000)}`);

const resultados = [];
const ok = (nome, cond, detalhe) => {
  resultados.push(Boolean(cond));
  console.log(`${cond ? "PASS" : "FAIL"} ${nome}${!cond && detalhe ? ` — ${detalhe}` : ""}`);
};

async function main() {
  let userId = null;
  try {
    const criado = await admin.auth.admin.createUser({ email, password: senha, email_confirm: true });
    if (criado.error) throw new Error(`não criou a conta descartável: ${criado.error.message}`);
    userId = criado.data.user.id;

    const usuario = createClient(URL_SUPABASE, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, semSessao);
    const login = await usuario.auth.signInWithPassword({ email, password: senha });
    if (login.error) throw new Error(`não entrou com a conta descartável: ${login.error.message}`);

    const base = { id_user: userId, nome: "Smoke Cadastro", email };

    const comoAdmin = await usuario.from("Usuarios").insert({ ...base, contato: contato(), role: "admin" });
    ok("pela API, a conta não se cadastra como admin", comoAdmin.error?.code === "42501", comoAdmin.error?.code ?? "aceito");

    const comPlano = await usuario.from("Usuarios").insert({ ...base, contato: contato(), role: "psicologo", plano: "gestao_marketing" });
    ok("pela API, a conta não se cadastra com plano pago", comPlano.error?.code === "42501", comPlano.error?.code ?? "aceito");

    const normal = await usuario
      .from("Usuarios")
      .insert({ ...base, contato: contato(), crp: null, role: "psicologo", aprovado: true, crp_conferido: false })
      .select("id")
      .single();
    ok("o cadastro igual ao do site funciona", !normal.error && normal.data?.id, normal.error?.message);

    const segunda = await usuario.from("Usuarios").insert({ ...base, contato: contato(), role: "psicologo" });
    ok("não cria uma segunda linha para a mesma conta", segunda.error?.code === "23505", segunda.error?.code ?? "aceito");

    const eAdmin = await usuario.rpc("is_admin");
    ok("is_admin() é falso para a conta", eAdmin.data === false, JSON.stringify(eAdmin.error ?? eAdmin.data));

    const pacientes = await usuario.from("Paciente").select("id", { count: "exact", head: true });
    ok("a conta não enxerga pacientes de ninguém", (pacientes.count ?? 0) === 0, `viu ${pacientes.count}`);

    const editar = await usuario.from("Usuarios").update({ nome: "Smoke Cadastro Editado" }).eq("id_user", userId).select("id");
    ok("a conta edita o próprio nome", !editar.error && editar.data?.length === 1, editar.error?.message);

    const apagar = await usuario.from("Usuarios").delete().eq("id_user", userId).select("id");
    ok("a conta não apaga a própria linha", Boolean(apagar.error) || (apagar.data?.length ?? 0) === 0, "apagou");
  } finally {
    if (userId) {
      await admin.from("Usuarios").delete().eq("id_user", userId);
      await admin.from("Lead").delete().eq("email", email);
      const apagado = await admin.auth.admin.deleteUser(userId);
      console.log(apagado.error ? `ATENÇÃO: conta descartável não apagada (${apagado.error.message})` : "Limpeza concluída.");
    }
  }
  const passou = resultados.filter(Boolean).length;
  console.log(`\n${passou}/${resultados.length} verificações passaram.`);
  if (passou !== resultados.length) process.exitCode = 1;
}

await main();
