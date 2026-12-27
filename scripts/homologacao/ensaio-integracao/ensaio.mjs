// Ensaio da publicação em banco LOCAL (JON-131 / JON-117): estado da main com dados sintéticos -> cópia -> pendentes
// aplicadas uma a uma (tempo e bloqueios) -> restauração em banco vazio -> rollbacks com dados novos já gravados.
//
//   APAGA o banco local. Precisa de: stack local no ar (`supabase start`), docker, psql, gpg e Node.
//   node scripts/homologacao/ensaio-integracao/ensaio.mjs --confirm-reset [--pasta /tmp/ensaio]
//
// Nada sai da máquina: o único destino é o Supabase local (127.0.0.1). Senhas e chave GPG são geradas na pasta do ensaio.
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyIntegrity, verifyRestorable } from "../../backup/verify-backup.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../..");
if (!process.argv.includes("--confirm-reset")) {
  console.error("Este ensaio apaga o banco LOCAL. Repita com --confirm-reset.");
  process.exit(1);
}
const argPasta = process.argv.indexOf("--pasta");
const PASTA = path.resolve(argPasta > 0 ? process.argv[argPasta + 1] : path.join(os.tmpdir(), "ensaio-integracao"));
fs.mkdirSync(PASTA, { recursive: true, mode: 0o700 });
const PENDING = path.join(ROOT, "supabase/pending");
const env = { ...process.env, SUPABASE_TELEMETRY_DISABLED: "1" };

const status = execFileSync("supabase", ["status", "-o", "env"], { cwd: ROOT, encoding: "utf8", env, stdio: ["ignore", "pipe", "ignore"] });
const DB = /^DB_URL="(.*)"$/m.exec(status)?.[1];
if (!DB || !["127.0.0.1", "localhost"].includes(new URL(DB).hostname)) throw new Error("o ensaio só roda no Supabase local (supabase start)");
const urlDe = (base, user) => {
  const u = new URL(DB);
  u.pathname = `/${base}`;
  if (user) u.username = user;
  u.searchParams.set("sslmode", "disable");
  return u.toString();
};

function psql(args, { db = DB, input } = {}) {
  const r = spawnSync("psql", [db, "-X", "-qAt", "-v", "ON_ERROR_STOP=1", ...args], { input, encoding: "utf8", maxBuffer: 256e6, env: { ...env, PGOPTIONS: "-c client_min_messages=warning" } });
  if (r.status !== 0) throw new Error(`psql falhou: ${r.stderr.trim()}`);
  return r.stdout.trim();
}
const sql = (query, opts) => psql(["-c", query], opts);
const secao = (titulo) => console.log(`\n## ${titulo}`);
const segredo = (nome) => {
  const file = path.join(PASTA, nome);
  if (!fs.existsSync(file)) fs.writeFileSync(file, `Ens-${randomBytes(18).toString("base64url")}`, { mode: 0o600 });
  return fs.readFileSync(file, "utf8").trim();
};

// ---------------------------------------------------------------- fotografia
/** Por tabela, contagem e md5 das linhas nas colunas que existiam na primeira foto; somas e o relatório de caixa de cada dono. */
function foto(colunas, db = DB) {
  if (!colunas.lista) {
    colunas.lista = JSON.parse(sql(`select json_object_agg(t, c) from (
      select table_schema || '.' || table_name as t, json_agg(column_name order by ordinal_position) as c
      from information_schema.columns join information_schema.tables using (table_schema, table_name)
      where table_type = 'BASE TABLE' and (table_schema = 'public' or (table_schema = 'auth' and table_name in ('users','identities'))
        or (table_schema = 'storage' and table_name in ('buckets','objects')))
      group by 1) x`, { db }));
  }
  const tabelas = {};
  for (const [table, list] of Object.entries(colunas.lista).sort()) {
    const cols = list.map((c) => `"${c}"`).join(",");
    tabelas[table] = sql(`select count(*) || ':' || coalesce(md5(string_agg(x, '|' order by x)), '-') from (select row(${cols})::text as x from ${table}) t`, { db });
  }
  const somas = {
    "pedidos por canal e status": sql("select json_agg(x order by x.k) from (select fulfillment_type || '/' || status as k, count(*) n, sum(subtotal) sub, sum(delivery_fee) taxa, sum(discount_amount) desconto, sum(total) total from orders group by 1) x", { db }),
    itens: sql("select count(*) || ' linhas, ' || sum(subtotal) from order_items", { db }),
    caixas: sql("select count(*) || ' caixas, abertura ' || sum(opening_amount) || ', esperado ' || coalesce(sum(expected_cash), 0) || ', contado ' || coalesce(sum(counted_cash), 0) from cash_sessions", { db }),
    cobrancas: sql("select count(*) || ' cobranças, ' || sum(amount) from billing_payments", { db }),
  };
  const relatorio = {};
  for (const line of sql("select r.slug || ' ' || m.user_id from restaurants r join restaurant_members m on m.restaurant_id = r.id and m.role = 'OWNER' where r.slug like 'ensaio-%' order by 1", { db }).split("\n")) {
    const [slug, user] = line.split(" ");
    const claims = JSON.stringify({ sub: user, role: "authenticated" });
    const como = (query) => psql(["-f", "-"], { db, input: `begin;\ndo $$ begin perform set_config('request.jwt.claims', '${claims}', true); end $$;\nset local role authenticated;\n${query};\nrollback;\n` });
    relatorio[slug] = {
      atual: JSON.parse(como("select to_jsonb(x) from cash_current() x") || "null"),
      historico: JSON.parse(como("select coalesce(jsonb_agg(to_jsonb(x)), '[]') from cash_history(100) x")),
    };
  }
  return { tabelas, somas, relatorio };
}

/** Compara duas fotos pelo que existia na primeira. Devolve a lista de diferenças (vazia = nada mudou). */
function diferencas(a, b) {
  const out = [];
  for (const k of Object.keys(a.tabelas)) if (a.tabelas[k] !== b.tabelas[k]) out.push(`tabela ${k}: ${a.tabelas[k].split(":")[0]} -> ${b.tabelas[k].split(":")[0]} linhas, conteúdo diferente`);
  for (const k of Object.keys(a.somas)) if (a.somas[k] !== b.somas[k]) out.push(`soma "${k}" diferente`);
  for (const [loja, v] of Object.entries(a.relatorio)) {
    const w = b.relatorio[loja];
    const linhas = [["caixa aberto", v.atual, w.atual], ...v.historico.map((x, i) => [`caixa ${i}`, x, w.historico[i]])];
    const campos = new Set();
    for (const [, x, y] of linhas) for (const c of Object.keys(x ?? {})) if (JSON.stringify(x[c]) !== JSON.stringify(y?.[c])) campos.add(c);
    if (v.historico.length !== w.historico.length || campos.size) out.push(`relatório de caixa de ${loja}: ${v.historico.length} -> ${w.historico.length} linhas, campos diferentes: ${[...campos].join(", ") || "-"}`);
  }
  return out;
}

// ---------------------------------------------------------------- 1. estado da main
secao("Estado da main com dados sintéticos");
const mainDir = path.join(PASTA, "main");
fs.rmSync(mainDir, { recursive: true, force: true });
fs.mkdirSync(path.join(mainDir, "supabase"), { recursive: true });
const tar = execFileSync("git", ["archive", "origin/main", "supabase/migrations"], { cwd: ROOT, maxBuffer: 64e6 });
execFileSync("tar", ["-x", "-C", mainDir], { input: tar });
fs.copyFileSync(path.join(ROOT, "supabase/config.toml"), path.join(mainDir, "supabase/config.toml"));
execFileSync("supabase", ["db", "reset", "--local"], { cwd: mainDir, env, stdio: "ignore" });
psql(["-v", `senha=${segredo("senha-donos")}`, "-f", path.join(HERE, "semente-main.sql")]);
console.log(sql("select 'lojas ' || (select count(*) from restaurants) || ', pedidos ' || (select count(*) from orders) || ', itens ' || (select count(*) from order_items) || ', histórico ' || (select count(*) from order_status_history) || ', caixas ' || (select count(*) from cash_sessions) || ' (' || (select count(*) from cash_sessions where closed_at is null) || ' abertos), assinaturas ' || (select count(*) from billing_subscriptions) || ', contas sem documento ' || (select count(*) from profiles where document is null)"));
const naMain = new Set(execFileSync("git", ["ls-tree", "--name-only", "origin/main", "supabase/migrations/"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean));
const faltam = [
  ...fs.readdirSync(path.join(ROOT, "supabase/migrations")).filter((f) => f.endsWith(".sql") && !naMain.has(`supabase/migrations/${f}`)).sort().map((f) => path.join(ROOT, "supabase/migrations", f)),
  ...fs.readdirSync(PENDING).filter((f) => f.endsWith(".sql")).sort().map((f) => path.join(PENDING, f)),
];
console.log(`migrations que faltam sobre a main: ${faltam.length}`);

// ---------------------------------------------------------------- 2. cópia de segurança
secao("Cópia de segurança");
const gnupg = path.join(PASTA, "gnupg");
if (!fs.existsSync(gnupg)) {
  fs.mkdirSync(gnupg, { mode: 0o700 });
  execFileSync("gpg", ["--homedir", gnupg, "--batch", "--pinentry-mode", "loopback", "--passphrase", "", "--quick-generate-key", "ensaio@invalid.local", "rsa3072", "encr", "1y"], { stdio: "ignore" });
}
if (sql("select count(*) from pg_roles where rolname = 'backup_ro'") === "0") psql(["-f", path.join(ROOT, "scripts/backup/create-backup-role.sql")]);
psql(["-f", "-"], { input: `alter role backup_ro password '${segredo("senha-backup")}';\n` });
// O servidor local é 17: pg_dump/pg_restore do próprio contêiner (o cliente do host pode ser mais antigo).
const container = execFileSync("docker", ["ps", "--format", "{{.Names}}", "--filter", "name=supabase_db_"], { encoding: "utf8" }).trim().split("\n")[0];
const wrapper = (nome, corpo) => {
  const file = path.join(PASTA, nome);
  fs.writeFileSync(file, `#!/bin/bash\nrun() { docker exec -i -e PGPASSWORD -e PGUSER -e PGDATABASE -e PGOPTIONS -e PGSSLMODE -e PGHOST=127.0.0.1 -e PGPORT=5432 ${container} "$@"; }\n${corpo}\n`, { mode: 0o700 });
  return ["bash", file];
};
const pgDump = wrapper("pg_dump17.sh", `out=""; args=()\nwhile [ $# -gt 0 ]; do case "$1" in --file) out="$2"; shift 2;; *) args+=("$1"); shift;; esac; done\nif [ -n "$out" ]; then run pg_dump "\${args[@]}" > "$out"; else run pg_dump "\${args[@]}"; fi`);
const pgRestore = wrapper("pg_restore17.sh", `args=(); file=""\nfor a in "$@"; do if [ -f "$a" ]; then file="$a"; else args+=("\${a/:${new URL(DB).port}/:5432}"); fi; done\nrun pg_restore "\${args[@]}" < "$file"`);
const backups = path.join(PASTA, "backups");
fs.rmSync(backups, { recursive: true, force: true });
const colunas = {};
const antes = foto(colunas);
const impressao = (db) => psql(["-f", path.join(ROOT, "scripts/backup/fingerprint.sql")], { db });
const impressaoOrigem = impressao(DB);
// Permissões lidas direto das listas de acesso: o fingerprint usa visões que escondem PUBLIC quando o dono é outro.
const PERMISSOES = `select format('função %s(%s): %s %s', p.proname, pg_get_function_identity_arguments(p.oid), case a.grantee when 0 then 'PUBLIC' else a.grantee::regrole::text end, a.privilege_type)
    from pg_proc p cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.pronamespace = 'public'::regnamespace and a.grantee <> p.proowner and a.grantee::regrole::text not in ('postgres','supabase_admin')
  union all select format('tabela %s: %s %s', c.relname, case a.grantee when 0 then 'PUBLIC' else a.grantee::regrole::text end, a.privilege_type)
    from pg_class c cross join lateral aclexplode(c.relacl) a where c.relnamespace = 'public'::regnamespace and a.grantee <> c.relowner and a.grantee::regrole::text not in ('postgres','supabase_admin')
  order by 1`;
const permissoes = (db) => sql(PERMISSOES, { db }).split("\n");
const permissoesOrigem = permissoes(DB);
const bucketsSemData = () => sql("select coalesce(jsonb_agg(to_jsonb(b) - 'created_at' - 'updated_at' order by id), '[]') from storage.buckets b");
const bucketsOrigem = bucketsSemData();
const origem = new URL(urlDe("postgres", "backup_ro"));
origem.password = segredo("senha-backup");
let t0 = Date.now();
const dump = spawnSync("node", [path.join(ROOT, "scripts/backup/backup-db.mjs")], {
  encoding: "utf8",
  env: { ...env, DATABASE_URL: origem.toString(), BACKUP_DIR: backups, BACKUP_GPG_RECIPIENT: "ensaio@invalid.local", BACKUP_GPG_HOME: gnupg, PG_DUMP_CMD: pgDump.join(" "), PG_RESTORE_CMD: pgRestore.join(" "), PSQL_CMD: "psql" },
});
if (dump.status !== 0) throw new Error(`backup falhou: ${dump.stderr}`);
const manifesto = path.join(backups, fs.readdirSync(backups).find((f) => f.endsWith(".manifest.json")));
console.log(`cópia cifrada feita em ${Date.now() - t0} ms pelo papel somente leitura, ${JSON.parse(fs.readFileSync(manifesto, "utf8")).bytes} bytes`);

// ---------------------------------------------------------------- 3. aplicar as pendentes
secao("Aplicação das migrations (uma transação cada)");
console.log("| Migration | ms | Tabelas com leitura e escrita bloqueadas | Só escrita bloqueada |\n|---|---|---|---|");
let total = 0;
for (const file of faltam) {
  t0 = Date.now();
  const out = psql(["-f", "-"], {
    input: `begin;\nset local lock_timeout = '5s';\ncreate temp table antes_dela on commit drop as select oid from pg_class where relkind = 'r';\n\\i ${file}\nselect 'LOCK|' || coalesce(string_agg(distinct n.nspname || '.' || c.relname || '=' || l.mode, ','), '')
  from pg_locks l join pg_class c on c.oid = l.relation join pg_namespace n on n.oid = c.relnamespace
 where l.pid = pg_backend_pid() and c.relkind = 'r' and n.nspname in ('public','auth','storage')
   and l.mode in ('AccessExclusiveLock','ExclusiveLock','ShareRowExclusiveLock','ShareLock')
   and c.oid in (select oid from antes_dela);\ncommit;\n`,
  });
  const ms = Date.now() - t0;
  total += ms;
  const locks = out.split("\n").find((l) => l.startsWith("LOCK|")).slice(5).split(",").filter(Boolean).map((x) => x.split("="));
  const exclusivas = [...new Set(locks.filter(([, m]) => m === "AccessExclusiveLock").map(([t]) => t.replace("public.", "")))].sort();
  const escrita = [...new Set(locks.map(([t]) => t.replace("public.", "")))].filter((t) => !exclusivas.includes(t)).sort();
  console.log(`| \`${path.basename(file, ".sql")}\` | ${ms} | ${exclusivas.join(", ") || "-"} | ${escrita.join(", ") || "-"} |`);
}
console.log(`total: ${total} ms para ${faltam.length} migrations`);
const depois = foto(colunas);
const mudou = diferencas(antes, depois);
console.log(`\ndados antigos (${Object.keys(antes.tabelas).length} tabelas, somas e relatório de caixa de ${Object.keys(antes.relatorio).length} donos): ${mudou.length ? "MUDARAM\n- " + mudou.join("\n- ") : "idênticos antes e depois"}`);

// ---------------------------------------------------------------- 4. restauração
secao("Restauração em banco vazio");
const COPIA = "ensaio_restaurado";
sql(`drop database if exists ${COPIA}`);
sql(`create database ${COPIA} template template0`);
// pré-requisito do destino: esquema e extensões que o dump filtrado por esquema não leva
sql('create schema extensions; create extension pgcrypto schema extensions; create extension "uuid-ossp" schema extensions', { db: urlDe(COPIA) });
const integridade = await verifyIntegrity(backups, manifesto);
console.log(`integridade do arquivo pelo manifesto: ${integridade.ok ? "ok" : integridade.reason}`);
t0 = Date.now();
// supabase_admin: na imagem local, só um superusuário recria os esquemas auth e storage (ver o resultado no arquivo).
const restaurado = await verifyRestorable(backups, integridade.manifest, { gpgHome: gnupg, restoreUrl: urlDe(COPIA, "supabase_admin"), pgRestoreCmd: pgRestore });
console.log(`restauração: ${restaurado.ok ? "ok" : restaurado.reason}, ${restaurado.entries} objetos, ${Date.now() - t0} ms (decifrar, restaurar e post-restore.sql)`);
const doBackup = diferencas(antes, foto(colunas, urlDe(COPIA)));
console.log(`linha a linha contra a origem: ${doBackup.length ? "DIFERENTE\n- " + doBackup.join("\n- ") : "idêntico"}`);
const impressaoCopia = impressao(urlDe(COPIA));
const estrutura = impressaoOrigem.split("\n").map((l, i) => [l.split("|")[0], l === impressaoCopia.split("\n")[i]]);
console.log(`estrutura (fingerprint.sql): ${estrutura.filter(([, ok]) => ok).length} de ${estrutura.length} itens iguais${estrutura.some(([, ok]) => !ok) ? "; diferentes: " + estrutura.filter(([, ok]) => !ok).map(([k]) => k).join(", ") : ""}`);

const permissoesCopia = permissoes(urlDe(COPIA));
const sobra = permissoesCopia.filter((l) => !permissoesOrigem.includes(l));
const falta = permissoesOrigem.filter((l) => !permissoesCopia.includes(l));
console.log(`permissões de tabelas e funções de public (anon, authenticated, service_role, PUBLIC): ${permissoesOrigem.length} na origem, ${falta.length} só na origem, ${sobra.length} só na cópia`);
for (const l of falta.slice(0, 8)) console.log(`- só na origem: ${l}`);
for (const l of sobra.slice(0, 8)) console.log(`- só na cópia: ${l}`);

// ---------------------------------------------------------------- 5. rollbacks com dados novos
secao("Rollbacks, do mais novo ao mais antigo, com dados novos gravados");
psql(["-f", path.join(HERE, "dados-novos.sql")]);
const comNovos = foto(colunas);
console.log("| Rollback | Perde | Altera linhas que continuam |\n|---|---|---|");
const COMPARA = `
create function pg_temp.perdas() returns text language plpgsql as $f$
declare t record; c record; n bigint; perde text[] := '{}'; altera text[] := '{}'; comuns text; antigas text;
begin
  for t in select nome from pg_temp.tabelas order by nome loop
    if to_regclass('public.' || quote_ident(t.nome)) is null then
      execute format('select count(*) from pg_temp.%I', 's_' || t.nome) into n;
      if n > 0 then perde := perde || format('tabela %s (%s)', t.nome, n); end if;
      continue;
    end if;
    for c in select a.attname from pg_attribute a
             where a.attrelid = ('pg_temp.' || quote_ident('s_' || t.nome))::regclass and a.attnum > 0 and not a.attisdropped loop
      continue when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = t.nome and column_name = c.attname);
      select p.padrao into antigas from pg_temp.padroes p where p.tabela = t.nome and p.coluna = c.attname;
      execute format('select count(*) from pg_temp.%I where %I is distinct from %s', 's_' || t.nome, c.attname, coalesce(antigas, 'null')) into n;
      if n > 0 then perde := perde || format('%s.%s (%s)', t.nome, c.attname, n); end if;
    end loop;
    select string_agg(format('%I', column_name), ',' order by ordinal_position) into comuns from information_schema.columns
     where table_schema = 'public' and table_name = t.nome
       and column_name in (select attname from pg_attribute where attrelid = ('pg_temp.' || quote_ident('s_' || t.nome))::regclass and attnum > 0 and not attisdropped);
    execute format('select count(*) from (select row(%s)::text from pg_temp.%I except all select row(%s)::text from public.%I) x', comuns, 's_' || t.nome, comuns, t.nome) into n;
    if n > 0 then altera := altera || format('%s (%s)', t.nome, n); end if;
  end loop;
  return 'PERDAS|' || coalesce(nullif(array_to_string(perde, ', '), ''), '-') || '|' || coalesce(nullif(array_to_string(altera, ', '), ''), '-');
end $f$;`;
const FOTOGRAFA = `
create temp table tabelas on commit drop as select tablename::text as nome from pg_tables where schemaname = 'public';
create temp table padroes on commit drop as select table_name::text as tabela, column_name::text as coluna, column_default::text as padrao
  from information_schema.columns where table_schema = 'public' and column_default ~ '^(true|false|[0-9.]+|''.*''::[a-z ]+(\\[\\])?)$';
do $d$ declare t record; begin for t in select nome from pg_temp.tabelas loop execute format('create temp table %I on commit drop as select * from public.%I', 's_' || t.nome, t.nome); end loop; end $d$;`;
for (const file of fs.readdirSync(PENDING).filter((f) => f.endsWith(".sql")).sort().reverse()) {
  const down = path.join(PENDING, "rollback", file.replace(/\.sql$/, ".down.sql"));
  const out = psql(["-f", "-"], { input: `begin;\n${COMPARA}\n${FOTOGRAFA}\n\\i ${down}\nselect pg_temp.perdas();\ndrop function pg_temp.perdas();\ncommit;\n` });
  const [, perde, altera] = out.split("\n").find((l) => l.startsWith("PERDAS|")).split("|");
  console.log(`| \`${file.replace(/\.sql$/, "")}\` | ${perde} | ${altera} |`);
  if (file.startsWith("20261212030000")) {
    const agora = foto(colunas);
    console.log(`| _parada recomendada: até aqui, relatório de caixa_ | ${resumoCaixa(comNovos, agora)} | |`);
  }
}
const noFim = foto(colunas);
console.log(`\ndepois de desfazer tudo, relatório de caixa: ${resumoCaixa(comNovos, noFim)}`);

// ---------------------------------------------------------------- 6. volta possível num projeto Supabase (sem superusuário)
secao("Recuperação num projeto novo, como postgres (sem superusuário)");
execFileSync("supabase", ["db", "reset", "--local"], { cwd: mainDir, env, stdio: "ignore" });
const claro = path.join(PASTA, "claro.dump");
execFileSync("gpg", ["--homedir", gnupg, "--batch", "--yes", "-q", "-o", claro, "-d", path.join(backups, integridade.manifest.file)]);
try {
  const dados = (args) => execFileSync(pgRestore[0], [pgRestore[1], "--data-only", "--no-owner", ...args, "-f", "-", claro], { encoding: "utf8", maxBuffer: 256e6, env: { ...env, PGDATABASE: "postgres", PGUSER: "postgres" } });
  const script = `begin;\nset session_replication_role = replica;\ndo $$ declare t record; begin for t in select tablename from pg_tables where schemaname = 'public' loop execute format('delete from public.%I', t.tablename); end loop; end $$;\ndelete from auth.identities;\ndelete from auth.users;\n${dados(["-n", "auth", "-t", "users", "-t", "identities"])}\n${dados(["-n", "public"])}\ncommit;\n`;
  t0 = Date.now();
  psql(["-f", "-"], { input: script });
  console.log(`projeto novo com as migrations da main + só os dados (public, auth.users, auth.identities): ${Date.now() - t0} ms`);
  const volta = diferencas(antes, foto(colunas));
  console.log(`linha a linha contra a origem: ${volta.length ? "diferente\n- " + volta.join("\n- ") : "idêntico"}`);
  console.log(`registro do bucket sem as datas de criação e alteração: ${bucketsSemData() === bucketsOrigem ? "idêntico" : "DIFERENTE"}`);
} finally {
  fs.rmSync(claro, { force: true });
}

function resumoCaixa(a, b) {
  const soma = (f, campo) => Object.values(f.relatorio).flatMap((v) => v.historico).reduce((s, x) => s + Number(x[campo] ?? 0), 0).toFixed(2);
  return `vendas ${soma(a, "total_sales")} -> ${soma(b, "total_sales")}, pedidos ${soma(a, "orders_count")} -> ${soma(b, "orders_count")}`;
}
