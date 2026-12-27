// Homologação LOCAL completa sobre o Supabase local (`supabase start`: Postgres, Auth/GoTrue, Storage, PostgREST, Kong).
// Nunca fala com a nuvem: todas as URLs vêm de `supabase status` e passam pelo portão de check-target.mjs em modo local
// (só 127.0.0.1/localhost/::1). Não imprime chaves nem senhas.
//
//   node scripts/homologacao/local-supabase.mjs status      # portão + serviços (sem segredos)
//   node scripts/homologacao/local-supabase.mjs pending     # aplica supabase/pending/*.sql ainda não aplicadas (com registro)
//   node scripts/homologacao/local-supabase.mjs suites      # supabase/tests + supabase/pending/tests (todas desfazem os dados)
//   node scripts/homologacao/local-supabase.mjs users       # cria/atualiza os 3 usuários @homologacao.invalid pelo Auth real
//   node scripts/homologacao/local-supabase.mjs seed        # reset + seed sintéticos (com a confirmação de sessão)
//   node scripts/homologacao/local-supabase.mjs isolation   # isolamento entre lojas com JWT real (Auth + PostgREST + RLS)
//   node scripts/homologacao/local-supabase.mjs integration [filtro]  # Server Actions reais (src/integration/*.local.test.ts)
//   node scripts/homologacao/local-supabase.mjs concurrency # duas conexões reais: caixa (F06) e status (F12)
//   node scripts/homologacao/local-supabase.mjs all         # pending, suites, users, seed, isolation, concurrency, integration
//   node scripts/homologacao/local-supabase.mjs reset --confirm-reset   # DESTRUTIVO: `supabase db reset` do banco LOCAL
//
// A senha dos usuários sintéticos é gerada na primeira vez e fica em supabase/.temp/homologacao-local.json (ignorado
// pelo git). Só vale para o Supabase local.
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateTarget } from "./check-target.mjs";
import { SYNTHETIC_USERS } from "./create-users.mjs";
import { runScenarios, scenarios } from "./concurrency.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const STATE_FILE = path.join(ROOT, "supabase/.temp/homologacao-local.json");

/** Lê `supabase status -o env` (só do stack local) e devolve o ambiente que os scripts usam. */
export function parseStatusEnv(text) {
  const out = {};
  for (const line of String(text).split("\n")) {
    const match = /^([A-Z_]+)="?(.*?)"?$/.exec(line.trim());
    if (match) out[match[1]] = match[2];
  }
  return out;
}

export function localEnv() {
  let text;
  try {
    text = execFileSync("supabase", ["status", "-o", "env"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    throw new Error("Supabase local fora do ar: rode `supabase start` (precisa de Docker).");
  }
  const s = parseStatusEnv(text);
  const env = {
    HOMOLOG_TARGET: "local",
    NEXT_PUBLIC_SUPABASE_URL: s.API_URL,
    DATABASE_URL: s.DB_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: s.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: s.SERVICE_ROLE_KEY,
  };
  const gate = evaluateTarget({ HOMOLOG_TARGET: "local", NEXT_PUBLIC_SUPABASE_URL: env.NEXT_PUBLIC_SUPABASE_URL, DATABASE_URL: env.DATABASE_URL });
  for (const line of gate.lines) console.log(line);
  if (!gate.ok) throw new Error("portão recusou o alvo");
  if (!env.SUPABASE_SERVICE_ROLE_KEY || !env.NEXT_PUBLIC_SUPABASE_ANON_KEY) throw new Error("chaves locais ausentes no `supabase status`");
  return env;
}

function psql(env, args, extraEnv = {}) {
  return spawnSync("psql", [env.DATABASE_URL, "-X", "-v", "ON_ERROR_STOP=1", ...args], {
    encoding: "utf8",
    env: { ...process.env, ...extraEnv },
  });
}

function sqlValue(env, query) {
  const r = psql(env, ["-tA", "-c", query]);
  if (r.status !== 0) throw new Error(`consulta falhou: ${r.stderr}`);
  return r.stdout.trim();
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  } catch {
    return {};
  }
}

function writeState(state) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), { mode: 0o600 });
}

function password() {
  const state = readState();
  if (!state.password) {
    state.password = `Hml-${randomBytes(12).toString("base64url")}`;
    writeState(state);
  }
  return state.password;
}

// ---------- pending ----------
function applyPending(env) {
  psql(env, ["-q", "-c", "create schema if not exists homologacao_local; create table if not exists homologacao_local.applied_pending (name text primary key, applied_at timestamptz not null default now()); revoke all on schema homologacao_local from public, anon, authenticated;"]);
  const dir = path.join(ROOT, "supabase/pending");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const done = new Set(sqlValue(env, "select coalesce(string_agg(name, ','), '') from homologacao_local.applied_pending").split(",").filter(Boolean));
  for (const name of files) {
    if (done.has(name)) {
      console.log(`já aplicada: ${name}`);
      continue;
    }
    const r = psql(env, ["-q", "--single-transaction", "-f", path.join(dir, name), "-c", `insert into homologacao_local.applied_pending (name) values ('${name.replace(/'/g, "''")}')`]);
    if (r.status !== 0) throw new Error(`pendente ${name} falhou:\n${r.stderr.slice(-3000)}`);
    console.log(`aplicada: ${name}`);
  }
}

// ---------- suites ----------
function runSuites(env) {
  const scratch = fs.mkdtempSync(path.join(ROOT, "supabase/.temp/suite-"));
  const suites = [
    ...fs.readdirSync(path.join(ROOT, "supabase/tests")).filter((f) => f.endsWith(".sql")).sort().map((f) => `supabase/tests/${f}`),
    ...fs.readdirSync(path.join(ROOT, "supabase/pending/tests")).filter((f) => f.endsWith(".sql")).sort().map((f) => `supabase/pending/tests/${f}`),
  ];
  let total = 0;
  const failed = [];
  for (const suite of suites) {
    // Tudo numa transação só: dados sintéticos (inclusive os pré-requisitos de tenant_isolation) somem no fim.
    // storage.allow_delete_query: o Supabase real só deixa apagar em storage.objects pela API do Storage, que liga
    // esta opção e então apaga COM o papel do usuário (a RLS continua valendo). A suíte reproduz isso.
    const wrapper = path.join(scratch, path.basename(suite));
    // tenant_isolation escolhe as duas lojas mais antigas do banco: as lojas sintéticas da homologação saem só
    // dentro desta transação (a suíte sempre termina em erro, então nada é apagado de verdade).
    const pre = suite.endsWith("tenant_isolation.sql")
      ? "delete from public.restaurants where slug in ('lanchonete-teste', 'loja-z');\n" +
        `\\i ${path.join(ROOT, "scripts/checkout-lab/seed-tenants.sql")}\n`
      : "";
    fs.writeFileSync(wrapper, `begin;\nset local storage.allow_delete_query = 'true';\n${pre}\\i ${path.join(ROOT, suite)}\n`);
    const r = psql(env, ["-f", wrapper]);
    const output = `${r.stdout}\n${r.stderr}`;
    const match = /RESULTADO: OK \| (\d+) verificacoes/.exec(output);
    if (r.status === 3 && match && !output.includes("RESULTADO: FALHOU")) {
      total += Number(match[1]);
      console.log(`OK ${suite}: ${match[1]} verificações (desfeitas)`);
    } else {
      failed.push(suite);
      console.log(`FALHOU ${suite}:\n${output.split("\n").filter((l) => /ERROR|FALHOU/.test(l)).slice(0, 6).join("\n")}`);
    }
  }
  fs.rmSync(scratch, { recursive: true, force: true });
  console.log(`SUÍTES: ${suites.length - failed.length}/${suites.length} OK | ${total} verificações`);
  if (failed.length) throw new Error(`suítes com falha: ${failed.join(", ")}`);
}

// ---------- users ----------
async function admin(env, method, route, body) {
  const response = await fetch(new URL(`/auth/v1/admin${route}`, env.NEXT_PUBLIC_SUPABASE_URL), {
    method,
    headers: {
      "content-type": "application/json",
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : null };
}

async function ensureUsers(env) {
  const pass = password();
  for (const user of SYNTHETIC_USERS) {
    const created = await admin(env, "POST", "/users", {
      email: user.email,
      password: pass,
      email_confirm: true,
      user_metadata: { name: user.name, phone: user.phone, document: user.document },
    });
    if (created.status === 200 || created.status === 201) {
      console.log(`criado: ${user.email}`);
      continue;
    }
    const id = sqlValue(env, `select id from auth.users where lower(email) = lower('${user.email}')`);
    if (!id) throw new Error(`não consegui criar ${user.email} (HTTP ${created.status})`);
    const updated = await admin(env, "PUT", `/users/${id}`, { password: pass, email_confirm: true });
    if (updated.status !== 200) throw new Error(`não consegui atualizar ${user.email} (HTTP ${updated.status})`);
    // Mantém o perfil igual à lista sintética (documentos fictícios que não colidem com as suítes SQL).
    const synced = psql(env, ["-c",
      `update public.profiles set document = '${user.document}', phone = '${user.phone}' where user_id = '${id}'`]);
    if (synced.status !== 0) throw new Error(`não consegui alinhar o perfil de ${user.email}: ${synced.stderr.slice(-500)}`);
    console.log(`já existia (senha local reposta): ${user.email}`);
  }
}

// ---------- seed ----------
function seed(env) {
  for (const file of ["reset-homologacao.sql", "seed-homologacao.sql"]) {
    const r = psql(env, ["-c", "set menunext.homologacao = 'confirmada'", "-f", path.join(ROOT, "scripts/homologacao", file)]);
    const notice = `${r.stdout}\n${r.stderr}`.split("\n").find((l) => /RESET OK|SEED OK|RECUSADO/.test(l));
    if (r.status !== 0) throw new Error(`${file} falhou: ${notice ?? r.stderr.slice(-2000)}`);
    console.log(notice?.replace(/^.*NOTICE:\s*/, "") ?? `${file}: ok`);
  }
}

// ---------- isolation ----------
export async function signIn(env, email) {
  const response = await fetch(new URL("/auth/v1/token?grant_type=password", env.NEXT_PUBLIC_SUPABASE_URL), {
    method: "POST",
    headers: { "content-type": "application/json", apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY },
    body: JSON.stringify({ email, password: password() }),
  });
  const json = await response.json();
  if (!response.ok || !json.access_token) throw new Error(`login falhou para ${email} (HTTP ${response.status})`);
  return { jwt: json.access_token, userId: json.user.id };
}

async function rest(env, jwt, method, route, body, extraHeaders = {}) {
  const response = await fetch(new URL(`/rest/v1/${route}`, env.NEXT_PUBLIC_SUPABASE_URL), {
    method,
    headers: {
      apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      authorization: `Bearer ${jwt ?? env.NEXT_PUBLIC_SUPABASE_ANON_KEY}`,
      "content-type": "application/json",
      prefer: "return=representation",
      ...extraHeaders,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: response.status, json };
}

async function isolation(env) {
  const ids = Object.fromEntries(
    sqlValue(env, "select string_agg(slug || '=' || id, ',') from public.restaurants where slug in ('lanchonete-teste','loja-z')")
      .split(",")
      .map((pair) => pair.split("=")),
  );
  if (!ids["lanchonete-teste"] || !ids["loja-z"]) throw new Error("rode `seed` antes");
  // Um pedido em cada loja, criado pelo caminho do servidor (service_role), sem depender do relógio: Loja Z é 24 h e a
  // Lanchonete recebe o pedido por um registro direto (só para o teste de leitura; o fluxo de pedido está no E2E).
  sqlValue(env, `select count(*) from public.create_order('loja-z', 'Cliente Sintetico Z', '11988880001', 'pickup', 'cash', jsonb_build_array(jsonb_build_object('product_id', (select id from public.products where restaurant_id = '${ids["loja-z"]}' limit 1), 'quantity', 1)), 'iso-z-1')`);
  sqlValue(env, `insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key) values ('${ids["lanchonete-teste"]}', 9001, 'Cliente Sintetico L', '11988880002', 'pickup', 'cash', 25, 25, 'iso-l-1') returning 1`);

  const ownerA = await signIn(env, "owner-a@homologacao.invalid");
  const staffB = await signIn(env, "staff-b@homologacao.invalid");
  const ownerZ = await signIn(env, "owner-z@homologacao.invalid");
  const checks = [];
  const check = (label, ok) => {
    checks.push({ label, ok });
    console.log(`${ok ? "ok" : "FALHOU"}: ${label}`);
  };
  const orders = async (jwt, rid) => (await rest(env, jwt, "GET", `orders?select=id&restaurant_id=eq.${rid}`)).json;

  check("OWNER A vê o pedido da Lanchonete Teste", (await orders(ownerA.jwt, ids["lanchonete-teste"]))?.length === 1);
  check("STAFF B vê o pedido da Lanchonete Teste", (await orders(staffB.jwt, ids["lanchonete-teste"]))?.length === 1);
  check("OWNER A não vê pedidos da Loja Z", (await orders(ownerA.jwt, ids["loja-z"]))?.length === 0);
  check("STAFF B não vê pedidos da Loja Z", (await orders(staffB.jwt, ids["loja-z"]))?.length === 0);
  check("OWNER Z vê o próprio pedido", (await orders(ownerZ.jwt, ids["loja-z"]))?.length === 1);
  check("OWNER Z não vê pedidos da Lanchonete Teste", (await orders(ownerZ.jwt, ids["lanchonete-teste"]))?.length === 0);
  check("anônimo não lista pedidos", (await orders(null, ids["lanchonete-teste"]))?.length === 0);
  const patch = await rest(env, ownerZ.jwt, "PATCH", `products?restaurant_id=eq.${ids["lanchonete-teste"]}`, { name: "invadido" });
  check("OWNER Z não altera produto da Lanchonete Teste", Array.isArray(patch.json) && patch.json.length === 0);
  check("produto da Lanchonete Teste intacto", sqlValue(env, `select count(*) from public.products where name = 'invadido'`) === "0");
  const members = await rest(env, ownerZ.jwt, "GET", `restaurant_members?select=user_id&restaurant_id=eq.${ids["lanchonete-teste"]}`);
  check("OWNER Z não vê membros da Lanchonete Teste", Array.isArray(members.json) && members.json.length === 0);

  // Storage real: o envio é só do servidor; STAFF B não apaga; OWNER Z não apaga; OWNER A apaga o próprio arquivo.
  const object = `${ids["lanchonete-teste"]}/homologacao-${Date.now()}.png`;
  const png = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");
  const storage = (jwt, method, route, body, type) =>
    fetch(new URL(`/storage/v1/${route}`, env.NEXT_PUBLIC_SUPABASE_URL), {
      method,
      headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, authorization: `Bearer ${jwt}`, ...(type ? { "content-type": type } : {}) },
      body,
    });
  const bucket = sqlValue(env, "select id from storage.buckets order by created_at limit 1");
  if (bucket) {
    const direct = await storage(ownerA.jwt, "POST", `object/${bucket}/${object}`, png, "image/png");
    check("OWNER A não envia arquivo direto pela API do Storage", !direct.ok);
    const up = await storage(env.SUPABASE_SERVICE_ROLE_KEY, "POST", `object/${bucket}/${object}`, png, "image/png");
    check(`o servidor envia o arquivo na pasta da loja (Storage, bucket ${bucket})`, up.ok);
    for (const [who, jwt] of [["STAFF B", staffB.jwt], ["OWNER Z", ownerZ.jwt]]) {
      await storage(jwt, "DELETE", `object/${bucket}/${object}`);
      check(`${who} não apaga o arquivo da Lanchonete (Storage API)`, sqlValue(env, `select count(*) from storage.objects where bucket_id = '${bucket}' and name = '${object}'`) === "1");
    }
    await storage(ownerA.jwt, "DELETE", `object/${bucket}/${object}`);
    check("OWNER A apaga o próprio arquivo (Storage API)", sqlValue(env, `select count(*) from storage.objects where bucket_id = '${bucket}' and name = '${object}'`) === "0");
  } else {
    check("bucket de Storage existe", false);
  }
  const failed = checks.filter((c) => !c.ok);
  console.log(`ISOLAMENTO: ${checks.length - failed.length}/${checks.length} OK`);
  if (failed.length) throw new Error("isolamento com falha");
}

// ---------- reset ----------
// ---------- integration ----------
/** Zera o contador de tentativas LOCAL (os ensaios gastam limites reais) e refaz o seed sintético. */
function freshStores(env) {
  const r = psql(env, ["-c", "delete from public.rate_limits"]);
  if (r.status !== 0) throw new Error(`não consegui zerar o contador local: ${r.stderr.slice(-500)}`);
  seed(env);
}

/** Arquivos de ensaio em src/integration que casam com algum filtro (todos os *.local.test.ts por padrão). */
function integrationFiles(filters) {
  const dir = path.join(ROOT, "src", "integration");
  const all = fs.readdirSync(dir).filter((f) => f.endsWith(".local.test.ts")).sort();
  const wanted = filters.length > 0 ? filters : [".local.test.ts"];
  return all.filter((f) => wanted.some((w) => f.includes(w.replace(/^.*\//, "")))).map((f) => `src/integration/${f}`);
}

function integration(env, filters) {
  const files = integrationFiles(filters);
  if (files.length === 0) throw new Error(`nenhum ensaio casa com: ${filters.join(" ") || "*.local.test.ts"}`);
  // Ambiente MÍNIMO e explícito: nada de .env da máquina (Turnstile, geocodificação, chaves de produção) vaza para o
  // ensaio; só as URLs/chaves do stack local, já aprovadas pelo portão.
  const childEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NODE_ENV: "test",
    HOMOLOG_LOCAL: "1",
    NEXT_PUBLIC_SUPABASE_URL: env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY,
    HOMOLOG_LOCAL_PASSWORD: password(),
    TZ: "UTC",
  };
  // Cada arquivo roda em processo próprio, sobre lojas recém-semeadas e contador zerado: os ensaios mudam
  // horário/frete, abrem caixa e gastam limites, e um arquivo não pode herdar o estado do anterior.
  const failed = [];
  for (const file of files) {
    freshStores(env);
    console.log(`\n== ensaio ${file}`);
    const r = spawnSync("npx", ["vitest", "run", file], { cwd: ROOT, stdio: "inherit", env: childEnv });
    if (r.status !== 0) failed.push(file);
  }
  // O banco local volta ao seed limpo de qualquer jeito.
  freshStores(env);
  if (failed.length > 0) throw new Error(`ensaio de integração local falhou: ${failed.join(", ")}`);
  console.log(`INTEGRAÇÃO: OK | ${files.length} arquivo(s), cada um sobre seed limpo`);
}

// ---------- concurrency ----------
async function concurrency(env) {
  const ok = await runScenarios(env.DATABASE_URL, Object.keys(scenarios), async () => freshStores(env));
  freshStores(env);
  if (!ok) throw new Error("ensaio de concorrência falhou");
}

function reset(confirmed) {
  if (!confirmed) throw new Error("RECUSADO: reset é destrutivo; repita com --confirm-reset (só afeta o Supabase LOCAL).");
  execFileSync("supabase", ["db", "reset", "--local", "--no-seed"], { cwd: ROOT, stdio: "inherit" });
}

async function main() {
  const command = process.argv[2] ?? "status";
  const env = localEnv();
  if (command === "status") {
    console.log(`API local: ${new URL(env.NEXT_PUBLIC_SUPABASE_URL).host} | Postgres: ${sqlValue(env, "select current_setting('server_version')")}`);
    console.log(`migrations registradas: ${sqlValue(env, "select count(*) from supabase_migrations.schema_migrations")}`);
    return;
  }
  if (command === "reset") return reset(process.argv.includes("--confirm-reset"));
  if (command === "pending" || command === "all") applyPending(env);
  if (command === "suites" || command === "all") runSuites(env);
  if (command === "users" || command === "all") await ensureUsers(env);
  if (command === "seed" || command === "all") seed(env);
  if (command === "isolation" || command === "all") await isolation(env);
  if (command === "concurrency" || command === "all") await concurrency(env);
  if (command === "integration" || command === "all") integration(env, command === "integration" ? process.argv.slice(3) : []);
  if (!["pending", "suites", "users", "seed", "isolation", "concurrency", "integration", "all"].includes(command)) {
    throw new Error(`comando desconhecido: ${command}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
