// Cria os 3 usuários SINTÉTICOS da homologação pela Auth Admin API do Supabase (o cadastro exige CPF/CNPJ no
// metadata, por isso não dá para usar o "Add user" do painel). NUNCA aponte para a produção.
//
//   HOMOLOG_SUPABASE_REF=<ref> NEXT_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co \
//   SUPABASE_SERVICE_ROLE_KEY=<chave da homologação> HOMOLOG_USER_PASSWORD=<senha forte, só da homologação> \
//   node scripts/homologacao/create-users.mjs            # simulação: só mostra o que faria
//   node scripts/homologacao/create-users.mjs --apply    # cria de fato
//
// Antes de qualquer chamada passa pelo mesmo portão de check-target.mjs. Não imprime senha nem chaves.
// Usuário que já existe (422 "already registered") é tratado como ok: o script pode ser repetido.
import { fileURLToPath } from "node:url";
import { evaluateTarget } from "./check-target.mjs";

/** Documentos de teste públicos (CPFs de exemplo amplamente divulgados), telefones fictícios, domínio .invalid. */
export const SYNTHETIC_USERS = Object.freeze([
  { email: "owner-a@homologacao.invalid", name: "Owner A Teste", phone: "11999990011", document: "52998224725" },
  { email: "staff-b@homologacao.invalid", name: "Staff B Teste", phone: "11999990012", document: "39053344705" },
  { email: "owner-z@homologacao.invalid", name: "Owner Z Teste", phone: "11999990013", document: "12345678909" },
]);

export function planUserCreation(env) {
  const gate = evaluateTarget(env);
  if (!gate.ok) return { ok: false, lines: gate.lines, requests: [] };
  const lines = [...gate.lines];
  const password = String(env.HOMOLOG_USER_PASSWORD ?? "");
  const serviceKey = String(env.SUPABASE_SERVICE_ROLE_KEY ?? "");
  if (!env.NEXT_PUBLIC_SUPABASE_URL) lines.push("RECUSADO: defina NEXT_PUBLIC_SUPABASE_URL (da homologação).");
  if (serviceKey.trim() === "") lines.push("RECUSADO: defina SUPABASE_SERVICE_ROLE_KEY (da homologação).");
  if (password.length < 12) lines.push("RECUSADO: HOMOLOG_USER_PASSWORD precisa ter 12+ caracteres.");
  if (lines.some((line) => line.startsWith("RECUSADO"))) return { ok: false, lines, requests: [] };

  const endpoint = new URL("/auth/v1/admin/users", String(env.NEXT_PUBLIC_SUPABASE_URL)).toString();
  const requests = SYNTHETIC_USERS.map((user) => ({
    email: user.email,
    url: endpoint,
    body: {
      email: user.email,
      password,
      email_confirm: true,
      user_metadata: { name: user.name, phone: user.phone, document: user.document },
    },
  }));
  return { ok: true, lines, requests, serviceKey };
}

async function main() {
  const apply = process.argv.includes("--apply");
  const plan = planUserCreation(process.env);
  for (const line of plan.lines) console.log(line);
  if (!plan.ok) {
    process.exitCode = 1;
    return;
  }
  for (const request of plan.requests) {
    if (!apply) {
      console.log(`simulação: criaria ${request.email}`);
      continue;
    }
    const response = await fetch(request.url, {
      method: "POST",
      headers: { "content-type": "application/json", apikey: plan.serviceKey, authorization: `Bearer ${plan.serviceKey}` },
      body: JSON.stringify(request.body),
    });
    const text = await response.text();
    if (response.ok) console.log(`criado: ${request.email}`);
    else if (response.status === 422 && /already|registered|exists/i.test(text)) console.log(`já existia: ${request.email}`);
    else {
      console.log(`FALHOU: ${request.email} (HTTP ${response.status})`);
      process.exitCode = 1;
    }
  }
  if (!apply) console.log("Nada foi criado. Repita com --apply depois de conferir o alvo.");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main();
}
