// JON-118, controle 4: profiles conferido por chamada direta à API (Auth + PostgREST), com contas sintéticas.
// Vale para o Supabase LOCAL e nada mais.
//
//   node scripts/homologacao/perfil-api.mjs            # espera a criação de perfil fechada ao cliente
//   node scripts/homologacao/perfil-api.mjs --antes    # banco sem a pendente: registra como a API respondia
import { execFileSync } from "node:child_process";
import { createHash, randomInt, randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const status = execFileSync("supabase", ["status", "-o", "env"], { cwd: ROOT, stdio: ["ignore", "pipe", "ignore"] }).toString();
const env = (name) => status.match(new RegExp(`^${name}="([^"]+)"`, "m"))?.[1];
const [API, ANON, SERVICE, DB] = ["API_URL", "ANON_KEY", "SERVICE_ROLE_KEY", "DB_URL"].map(env);
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(API ?? "") || !/@(127\.0\.0\.1|localhost):/.test(DB ?? "")) {
  throw new Error("este ensaio só roda contra o Supabase local");
}
const ANTES = process.argv.includes("--antes");
const sql = (q) => execFileSync("psql", [DB, "-X", "-qtA", "-v", "ON_ERROR_STOP=1", "-c", q]).toString().trim();

async function call(method, route, { key = ANON, token = key, body, prefer } = {}) {
  const response = await fetch(new URL(route, API), {
    method,
    headers: { apikey: key, authorization: `Bearer ${token}`, "content-type": "application/json", ...(prefer && { prefer }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : null };
}

/** CPF sintético com dígitos verificadores válidos. */
function cpf() {
  const digits = Array.from({ length: 9 }, () => randomInt(10));
  for (const size of [9, 10]) {
    const sum = digits.reduce((acc, d, i) => acc + d * (size + 1 - i), 0);
    digits.push(((sum * 10) % 11) % 10);
  }
  return digits.join("");
}

const run = randomUUID().slice(0, 8);
const password = `Local-${randomUUID()}`;
const email = (who) => `${who}-${run}@homologacao.invalid`;

async function signUp(who, data) {
  const r = await call("POST", "/auth/v1/signup", { body: { email: email(who), password, data } });
  return { status: r.status, token: r.json?.access_token, id: r.json?.user?.id, error: r.json?.msg ?? r.json?.message };
}

let fails = 0;
let total = 0;
const ok = (name, cond, extra) => {
  total += 1;
  if (!cond) fails += 1;
  console.log(cond ? "ok    " : "FALHOU", name, `[${extra}]`);
};
const profileOf = (id) => sql(`select coalesce(name, '') || '|' || is_master || '|' || (document is not null) || '|' || coalesce(trial_status, 'sem teste') from public.profiles where user_id = '${id}'`);
const tryInsert = (user) =>
  call("POST", "/rest/v1/profiles", { token: user.token, body: { user_id: user.id, name: "pela API", is_master: true } });
const answer = (r) => `HTTP ${r.status}${r.json?.code ? ` ${r.json.code}` : ""}`;

// ---------- cadastro normal (o gatilho cria o perfil) ----------
const owner = await signUp("dono", { name: "Dono API", phone: "11999990021", document: cpf(), store_name: "Loja API" });
ok("cadastro normal: conta com sessão", owner.status === 200 && !!owner.token, `HTTP ${owner.status} ${owner.error ?? ""}`);
ok("cadastro normal: perfil criado pelo gatilho", profileOf(owner.id) === "Dono API|false|true|active", profileOf(owner.id));
const own = await call("GET", "/rest/v1/profiles?select=user_id", { token: owner.token });
ok("o dono lê o próprio perfil e só ele", own.json?.length === 1 && own.json[0].user_id === owner.id, answer(own));
const rename = await call("PATCH", `/rest/v1/profiles?user_id=eq.${owner.id}`, { token: owner.token, body: { name: "Dono Novo" }, prefer: "return=representation" });
ok("o dono altera o próprio nome", rename.json?.[0]?.name === "Dono Novo", answer(rename));
const promote = await call("PATCH", `/rest/v1/profiles?user_id=eq.${owner.id}`, { token: owner.token, body: { is_master: true } });
ok("o dono não altera o papel", promote.status === 403, answer(promote));

// ---------- criar perfil pela API ----------
const again = await tryInsert(owner);
const orphan = await signUp("sem-perfil", { name: "Sem Perfil", phone: "11999990022", document: cpf(), store_name: "Loja" });
sql(`delete from public.profiles where user_id = '${orphan.id}'`); // só um administrador faz isto: simula a linha ausente
const created = await tryInsert(orphan);
const isMaster = await call("POST", "/rest/v1/rpc/is_platform_admin", { token: orphan.token, body: {} });
const anon = await call("POST", "/rest/v1/profiles", { body: { user_id: randomUUID(), name: "visitante" } });
if (ANTES) {
  console.log(`antes: inserir o próprio perfil existente -> ${answer(again)}`);
  console.log(`antes: inserir com a linha ausente -> ${answer(created)}; is_platform_admin -> ${JSON.stringify(isMaster.json)}`);
  console.log(`antes: visitante -> ${answer(anon)}`);
} else {
  ok("API: perfil existente não é inserido pelo cliente", again.status === 403 && again.json?.code === "42501", answer(again));
  ok("API: com a linha ausente, o cliente não a cria", created.status === 403 && created.json?.code === "42501", answer(created));
  ok("API: a conta não passa a administradora", isMaster.json === false, JSON.stringify(isMaster.json));
  ok("API: visitante não insere perfil", anon.status === 401 && anon.json?.code === "42501", answer(anon));
}

// ---------- convite de equipe (sem documento) ----------
const store = await call("POST", "/rest/v1/rpc/create_restaurant", { token: owner.token, body: { p_name: "Loja API", p_slug: `loja-api-${run}` } });
ok("dono cria a loja", store.status === 200, answer(store));
const invite = await call("POST", "/rest/v1/rpc/create_restaurant_invite", { token: owner.token, body: { p_email: email("equipe") } });
const token = invite.json?.token;
ok("dono cria o convite", !!token, answer(invite));
const staff = await signUp("equipe", { name: "Equipe API", phone: "11999990023", invite_hash: createHash("sha256").update(String(token)).digest("hex") });
ok("convidado cria a conta sem documento", staff.status === 200 && !!staff.token, `HTTP ${staff.status} ${staff.error ?? ""}`);
ok("perfil do convidado criado pelo gatilho, sem teste grátis", profileOf(staff.id) === "Equipe API|false|false|sem teste", profileOf(staff.id));

// ---------- gravação de documento (caminho do servidor, passo 1 do onboarding) ----------
// vale para a conta sem documento que ainda não é de equipe nenhuma; o convidado grava antes de aceitar
const document = cpf();
const documentOf = () => sql(`select coalesce(document, '') from public.profiles where user_id = '${staff.id}'`);
const byClient = await call("POST", "/rest/v1/rpc/set_document_for_user", { token: staff.token, body: { p_user_id: staff.id, p_document: document } });
ok("o cliente não grava documento direto", byClient.status === 403, answer(byClient));
const byServer = await call("POST", "/rest/v1/rpc/set_document_for_user", { key: SERVICE, body: { p_user_id: staff.id, p_document: document } });
ok("o servidor grava o documento", byServer.status < 300, answer(byServer));
ok("documento gravado no perfil, com o teste grátis aberto", documentOf() === document && profileOf(staff.id).endsWith("|true|active"), profileOf(staff.id));

const accepted = await call("POST", "/rest/v1/rpc/accept_restaurant_invite", { token: staff.token, body: { p_token: token } });
ok("convidado entra na equipe", accepted.status === 200 && accepted.json?.role === "STAFF", `${answer(accepted)} ${accepted.json?.role ?? ""}`);
const asMember = await call("POST", "/rest/v1/rpc/set_document_for_user", { key: SERVICE, body: { p_user_id: staff.id, p_document: cpf() } });
ok("depois de entrar na equipe o documento não muda", asMember.status === 400 && documentOf() === document, answer(asMember));

console.log(`RESULTADO: ${total - fails}/${total}`);
process.exit(fails ? 1 : 0);
