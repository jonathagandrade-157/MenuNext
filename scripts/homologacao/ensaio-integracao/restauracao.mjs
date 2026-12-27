// Prova da restauração que serve a um projeto Supabase: cópia do banco e do Storage -> "projeto novo" (migrations da main)
// -> restore-data.mjs e restore-storage.mjs -> login com a senha antiga, pedido com o número seguinte, painel e imagens.
//
//   APAGA o banco local. Precisa de: stack local no ar, docker, psql, gpg, Playwright global e uma cópia da main compilada.
//   NODE_PATH=$(npm root -g) node scripts/homologacao/ensaio-integracao/restauracao.mjs --confirm-reset --main-dir <cópia>
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../..");
const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
const MAIN_DIR = arg("--main-dir");
if (!process.argv.includes("--confirm-reset") || !MAIN_DIR) {
  console.error("uso: restauracao.mjs --confirm-reset --main-dir <cópia da main compilada> (apaga o banco LOCAL)");
  process.exit(1);
}
const env = { ...process.env, SUPABASE_TELEMETRY_DISABLED: "1" };
const status = execFileSync("supabase", ["status", "-o", "env"], { cwd: ROOT, encoding: "utf8", env, stdio: ["ignore", "pipe", "ignore"] });
const valor = (nome) => new RegExp(`^${nome}="(.*)"$`, "m").exec(status)?.[1];
const DB = valor("DB_URL");
const API = valor("API_URL");
const SERVICE = valor("SERVICE_ROLE_KEY");
for (const u of [DB, API]) if (!u || !["127.0.0.1", "localhost"].includes(new URL(u).hostname)) throw new Error("só roda no Supabase local");
Object.assign(env, { NEXT_PUBLIC_SUPABASE_URL: API, NEXT_PUBLIC_SUPABASE_ANON_KEY: valor("ANON_KEY"), SUPABASE_SERVICE_ROLE_KEY: SERVICE });
const PORTA = 3111;
const BASE = `http://localhost:${PORTA}`;
const BUCKET = "restaurant-assets";
const PASTA = fs.mkdtempSync(path.join(os.tmpdir(), "ensaio-restauracao-"));
const BACKUPS = path.join(PASTA, "backups");

const sql = (q) => execFileSync("psql", [DB, "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8", maxBuffer: 64e6, stdio: ["ignore", "pipe", "pipe"] }).trim();
const node = (script, args = [], extra = {}) => spawnSync("node", [path.join(ROOT, script), ...args], { cwd: ROOT, encoding: "utf8", env: { ...env, ...extra } });
const ok = (r, nome) => {
  if (r.status !== 0) throw new Error(`${nome}: ${(r.stderr || r.stdout).trim().split("\n").slice(-4).join(" | ")}`);
  return r.stdout.trim();
};
let falhas = 0;
const conferir = (nome, cond, detalhe = "") => {
  if (!cond) falhas += 1;
  console.log(`${cond ? "ok    " : "FALHOU"} ${nome}${cond || !detalhe ? "" : ` -> ${detalhe}`}`);
};
const resetMain = () => execFileSync("supabase", ["db", "reset", "--local"], { cwd: MAIN_DIR, env, stdio: "ignore" });
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
const storage = async (metodo, caminho, { body, type } = {}) =>
  // conexão nova a cada chamada: os scripts síncronos prendem o processo e o servidor fecha a conexão reaproveitada
  fetch(`${API}/storage/v1/${caminho}`, { method: metodo, headers: { Authorization: `Bearer ${SERVICE}`, apikey: SERVICE, Connection: "close", ...(type ? { "Content-Type": type } : {}) }, body });

/** Por tabela: linhas e md5 do conteúdo de public e das três tabelas de auth que a restauração leva. */
const foto = () => {
  const tabelas = sql("select table_schema || '.' || table_name from information_schema.tables where table_type = 'BASE TABLE' and (table_schema = 'public' or (table_schema = 'auth' and table_name in ('users','identities','mfa_factors'))) order by 1").split("\n");
  return Object.fromEntries(tabelas.map((t) => [t, sql(`select count(*) || ':' || coalesce(md5(string_agg(x, '|' order by x)), '-') from (select t::text as x from ${t} t) y`)]));
};

// ---------------------------------------------------------------- 1. origem
resetMain();
fs.writeFileSync(path.join(PASTA, "senha-donos"), `Ens-${randomBytes(18).toString("base64url")}`, { mode: 0o600 });
ok(node("scripts/homologacao/local-supabase.mjs", ["users"]), "usuários");
ok(node("scripts/homologacao/local-supabase.mjs", ["seed"]), "seed");
// o volume entra depois: o seed recusa um banco com contas de outro domínio
execFileSync("psql", [DB, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-v", `senha=${fs.readFileSync(path.join(PASTA, "senha-donos"), "utf8")}`, "-f", path.join(HERE, "semente-main.sql")], { stdio: "ignore" });
const SENHA = JSON.parse(fs.readFileSync(path.join(ROOT, "supabase/.temp/homologacao-local.json"), "utf8")).password;
const LOJA = sql("select id from public.restaurants where slug = 'lanchonete-teste'");
sql(`update public.restaurants set payment_pix = true where id = '${LOJA}';
     delete from public.business_hours where restaurant_id = '${LOJA}';
     insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order) select '${LOJA}', d, '00:00', '00:00', 1 from generate_series(0, 6) d;
     insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, secret, created_at, updated_at) select '${randomUUID()}', id, 'ensaio', 'totp', 'verified', 'JBSWY3DPEHPK3PXP', now(), now() from auth.users where email = 'owner-a@homologacao.invalid'`);
for (let i = 0; i < 3; i += 1) {
  sql(`select public.create_order('lanchonete-teste', 'Antes da copia ${i}', '1195555000${i}', 'pickup', 'pix', jsonb_build_array(jsonb_build_object('product_id', p.id, 'quantity', 1, 'addon_ids', '[]'::jsonb)), 'antes-${i}') from public.products p where p.restaurant_id = '${LOJA}' and p.name = 'X-Burger Teste'`);
}
const imagens = [`${LOJA}/logo.png`, `${LOJA}/banners/um.png`, `${LOJA}/banners/dois.png`, `${LOJA}/products/p1/1.png`, `${LOJA}/products/p1/2.png`].map((nome) => ({ nome, bytes: Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), randomBytes(2048)]) }));
for (const i of imagens) {
  const r = await storage("POST", `object/${BUCKET}/${i.nome}`, { body: i.bytes, type: "image/png" });
  if (!r.ok) throw new Error(`envio de imagem sintética: HTTP ${r.status}`);
}
const origem = foto();
const numeroAntes = Number(sql(`select max(order_number) from public.orders where restaurant_id = '${LOJA}'`));
console.log(`origem: ${sql("select (select count(*) from public.restaurants) || ' lojas, ' || (select count(*) from public.orders) || ' pedidos, ' || (select count(*) from auth.users) || ' contas'")}, ${imagens.length} imagens`);

// ---------------------------------------------------------------- 2. cópias
const gnupg = path.join(PASTA, "gnupg");
fs.mkdirSync(gnupg, { mode: 0o700 });
execFileSync("gpg", ["--homedir", gnupg, "--batch", "--pinentry-mode", "loopback", "--passphrase", "", "--quick-generate-key", "ensaio@invalid.local", "rsa3072", "encr", "1y"], { stdio: "ignore" });
if (sql("select count(*) from pg_roles where rolname = 'backup_ro'") === "0") execFileSync("psql", [DB, "-X", "-q", "-f", path.join(ROOT, "scripts/backup/create-backup-role.sql")], { stdio: "ignore" });
const senhaCopia = randomBytes(18).toString("hex");
execFileSync("psql", [DB, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", "-"], { input: `alter role backup_ro password '${senhaCopia}';\n` });
const container = execFileSync("docker", ["ps", "--format", "{{.Names}}", "--filter", "name=supabase_db_"], { encoding: "utf8" }).trim().split("\n")[0];
// pg_dump/pg_restore 17 do contêiner do banco (o cliente do host pode ser mais antigo que o servidor)
const wrapper = (nome, corpo) => {
  const file = path.join(PASTA, nome);
  fs.writeFileSync(file, `#!/bin/bash\nrun() { docker exec -i -e PGPASSWORD -e PGUSER -e PGDATABASE -e PGOPTIONS -e PGSSLMODE -e PGHOST=127.0.0.1 -e PGPORT=5432 ${container} "$@"; }\n${corpo}\n`, { mode: 0o700 });
  return `bash ${file}`;
};
const pgDump = wrapper("pg_dump.sh", `out=""; args=()\nwhile [ $# -gt 0 ]; do case "$1" in --file) out="$2"; shift 2;; *) args+=("$1"); shift;; esac; done\nif [ -n "$out" ]; then run pg_dump "\${args[@]}" > "$out"; else run pg_dump "\${args[@]}"; fi`);
const pgRestore = wrapper("pg_restore.sh", `args=(); file=""; out=""\nwhile [ $# -gt 0 ]; do case "$1" in -f) out="$2"; shift 2;; *) if [ -f "$1" ]; then file="$1"; else args+=("$1"); fi; shift;; esac; done\nif [ -n "$out" ]; then run pg_restore "\${args[@]}" -f - < "$file" > "$out"; else run pg_restore "\${args[@]}" < "$file"; fi`);
const copia = new URL(DB);
copia.username = "backup_ro";
copia.password = senhaCopia;
copia.searchParams.set("sslmode", "disable");
const comum = { BACKUP_DIR: BACKUPS, BACKUP_GPG_RECIPIENT: "ensaio@invalid.local", BACKUP_GPG_HOME: gnupg };
ok(node("scripts/backup/backup-db.mjs", [], { ...comum, DATABASE_URL: copia.toString(), PG_DUMP_CMD: pgDump, PG_RESTORE_CMD: pgRestore, PSQL_CMD: "psql" }), "cópia do banco");
console.log(ok(node("scripts/backup/backup-storage.mjs", [], { ...comum, SUPABASE_URL: API }), "cópia do Storage"));
const manifesto = (prefixo) => fs.readdirSync(BACKUPS).find((f) => f.startsWith(prefixo) && f.endsWith(".manifest.json"));
const doBanco = fs.readdirSync(BACKUPS).find((f) => f.endsWith(".manifest.json") && !f.startsWith("menunext-storage"));

const restaurarDados = () => node("scripts/backup/restore-data.mjs", ["--dir", BACKUPS, "--manifest", doBanco, "--gpg-home", gnupg], { RESTORE_DATABASE_URL: DB, PG_RESTORE_CMD: pgRestore, PSQL_CMD: "psql" });
const recusa = restaurarDados();
conferir("destino com dados é recusado", recusa.status === 1 && /já tem contas ou lojas/.test(recusa.stderr), recusa.stderr.trim().slice(-200));

// ---------------------------------------------------------------- 3. projeto novo e restauração
const apagar = await storage("DELETE", `object/${BUCKET}`, { body: JSON.stringify({ prefixes: imagens.map((i) => i.nome) }), type: "application/json" });
if (!apagar.ok) throw new Error(`limpeza do Storage: HTTP ${apagar.status}`);
resetMain();
conferir("projeto novo: sem contas, lojas ou imagens", sql("select (select count(*) from auth.users) || ' ' || (select count(*) from public.restaurants) || ' ' || (select count(*) from storage.objects)") === "0 0 0");
const dados = restaurarDados();
console.log(dados.stdout.trim());
conferir("restore-data.mjs terminou sem problema", dados.status === 0, dados.stderr.trim().slice(-400));
const arquivos = node("scripts/backup/restore-storage.mjs", ["--dir", BACKUPS, "--manifest", manifesto("menunext-storage"), "--gpg-home", gnupg], { RESTORE_SUPABASE_URL: API, RESTORE_SERVICE_ROLE_KEY: SERVICE });
console.log(arquivos.stdout.trim());
conferir("restore-storage.mjs: lista e SHA-256 conferidos", arquivos.status === 0, arquivos.stderr.trim().slice(-400));
let iguais = 0;
for (const i of imagens) {
  const r = await fetch(`${API}/storage/v1/object/public/${BUCKET}/${i.nome}`, { headers: { Connection: "close" } });
  if (r.ok && sha(Buffer.from(await r.arrayBuffer())) === sha(i.bytes)) iguais += 1;
}
conferir(`imagens servidas pelo endereço público com o mesmo conteúdo (${iguais} de ${imagens.length})`, iguais === imagens.length);
const volta = foto();
const diferentes = Object.keys(origem).filter((t) => origem[t] !== volta[t]);
conferir(`linha a linha contra a origem (${Object.keys(origem).length} tabelas)`, diferentes.length === 0, diferentes.map((t) => `${t}: ${origem[t].split(":")[0]} -> ${String(volta[t]).split(":")[0]}`).join(", "));
conferir("nenhum endereço completo de projeto gravado nas tabelas", sql("select count(*) from public.restaurants r where r::text ~ 'https?://[^,]*/storage/v1/'") === "0");

// ---------------------------------------------------------------- 4. o app sobre o banco restaurado
if ((await fetch(BASE).catch(() => null)) !== null) throw new Error(`porta ${PORTA} ocupada`);
const server = spawn("npx", ["next", "start", "-p", String(PORTA)], { cwd: MAIN_DIR, env, detached: true, stdio: "ignore" });
try {
  for (let i = 0; i < 60 && (await fetch(BASE).catch(() => null)) === null; i += 1) await new Promise((r) => setTimeout(r, 500));
  const { chromium } = require("playwright");
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "pt-BR", timezoneId: "America/Sao_Paulo" });
  await context.route(/^https:\/\/[^/]*(posthog|sentry|viacep)/, (r) => r.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const go = async (to) => {
    await page.goto(`${BASE}${to}`, { waitUntil: "networkidle", timeout: 60000 });
    await page.waitForTimeout(1200);
  };
  sql("delete from public.rate_limits");
  await go("/cadastro?mode=login");
  await page.locator('input[name="email"]').fill("owner-a@homologacao.invalid");
  await page.locator('input[name="password"]').fill(SENHA);
  await page.locator('input[name="password"]').press("Enter");
  await page.waitForURL(/\/painel/, { timeout: 30000 }).catch(() => {});
  conferir("login com a senha antiga", /\/painel/.test(page.url()), page.url());

  sql(`select public.create_order('lanchonete-teste', 'Depois da restauracao', '11955559999', 'pickup', 'pix', jsonb_build_array(jsonb_build_object('product_id', p.id, 'quantity', 1, 'addon_ids', '[]'::jsonb)), 'depois-1') from public.products p where p.restaurant_id = '${LOJA}' and p.name = 'X-Burger Teste'`);
  const numero = Number(sql(`select order_number from public.orders where restaurant_id = '${LOJA}' and customer_name = 'Depois da restauracao'`));
  conferir(`pedido novo com o número seguinte (${numeroAntes} -> ${numero})`, numero === numeroAntes + 1);

  await go("/painel/pedidos");
  const termos = page.getByRole("button", { name: "Aceitar e continuar" });
  if (await termos.count()) {
    await page.getByRole("checkbox").first().check();
    await termos.click();
    await page.waitForTimeout(2500);
    await go("/painel/pedidos");
  }
  const corpo = await page.locator("body").innerText();
  conferir("o painel abre e mostra o pedido novo", corpo.includes("Depois da restauracao"), corpo.slice(0, 200).replace(/\s+/g, " "));
  // os gatilhos estavam desligados só na sessão da carga: avançar um pedido grava exatamente uma linha de histórico
  const historico = () => Number(sql("select count(*) from public.order_status_history"));
  const linhas = historico();
  await page.getByRole("button", { name: /Confirmar pedido|Aceitar/ }).first().click();
  await page.waitForTimeout(4000);
  conferir(`avançar um pedido grava uma linha de histórico, sem repetição (${linhas} -> ${historico()})`, historico() === linhas + 1);
  await browser.close();
} finally {
  process.kill(-server.pid);
}

fs.rmSync(PASTA, { recursive: true, force: true });
console.log(`\n${falhas ? `FALHOU: ${falhas}` : "RESTAURAÇÃO PROVADA"}`);
process.exitCode = falhas ? 1 : 0;
