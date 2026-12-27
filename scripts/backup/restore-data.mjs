// Restauração SÓ DOS DADOS, sem superusuário: é a que serve a um projeto Supabase novo.
//
// Antes: criar o projeto e aplicar nele AS MESMAS migrations que a origem tinha. O destino precisa estar sem contas e sem lojas.
// O que faz, numa única transação, com `session_replication_role = replica` só nela (gatilhos e chaves estrangeiras desligados, para
// o cadastro não criar perfil de novo, o histórico não duplicar e a numeração não andar):
//   1) apaga o que as migrations semearam em public; 2) carrega auth.users, auth.identities e auth.mfa_factors;
//   3) carrega os dados de public, com as sequências. Depois roda post-restore.sql e CONFERE: linhas por tabela contra o
//   backup, chaves estrangeiras sem pai, contadores de pedido e sequências. As restrições de unicidade seguem valendo.
// Não leva os arquivos do Storage (restore-storage.mjs) nem as configurações do projeto (login, e-mail, chaves).
//
// Trava de segurança: banco local, ou projeto confirmado em `--allow-remote-ref <ref>` que não esteja em BACKUP_PROTECTED_REFS.
// Variáveis: RESTORE_DATABASE_URL, BACKUP_PROTECTED_REFS, PG_RESTORE_CMD, PSQL_CMD (cliente 17+).
// Uso: node scripts/backup/restore-data.mjs --dir backups --manifest <banco>.manifest.json [--allow-remote-ref <ref>]
//        [--gpg-home <pasta>] [--passphrase-file <arquivo>]
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { decryptFile, pgEnvFromUrl, readManifest, redact, removeIfExists, run, siblingTool, splitCommand, verifyAgainstManifest } from "./lib.mjs";

const AUTH_TABLES = ["users", "identities", "mfa_factors"];

/** Só localhost, ou um projeto confirmado pelo identificador e fora da lista de protegidos (produção). */
export function assertDataRestoreTarget(urlText, { allowRemoteRef, protectedRefs = [] } = {}) {
  let url;
  try { url = new URL(urlText); } catch { throw new Error("URL de destino inválida"); }
  if (!/^postgres(ql)?:$/.test(url.protocol)) throw new Error("URL de destino inválida");
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  // parâmetros como ?host= trocariam o destino depois desta conferência
  if ([...url.searchParams.keys()].some((k) => k !== "sslmode")) throw new Error("Recusado: na URL, o único parâmetro aceito é sslmode.");
  if (url.port === "6543") throw new Error("Recusado: a porta 6543 é o pooler em modo transação. Use a conexão direta ou o modo sessão (5432).");
  if (host === "localhost" || host === "127.0.0.1" || host === "::1") return { local: true };
  const user = decodeURIComponent(url.username);
  const ref = /^db\.([a-z0-9]{20})\.supabase\.co$/.exec(host)?.[1]
    ?? (/\.pooler\.supabase\.com$/.test(host) ? /^postgres\.([a-z0-9]{20})$/.exec(user)?.[1] : undefined);
  if (!ref) throw new Error("Recusado: o destino precisa ser localhost ou um projeto Supabase.");
  if (protectedRefs.map((r) => r.trim().toLowerCase()).filter(Boolean).includes(ref)) throw new Error("Recusado: este projeto está em BACKUP_PROTECTED_REFS (produção).");
  if (allowRemoteRef !== ref) throw new Error("Recusado: confirme o projeto de destino com --allow-remote-ref <ref> igual ao da URL.");
  return { local: false, ref };
}

/** Linhas por tabela dentro do SQL de dados do pg_restore (blocos COPY ... FROM stdin). */
export function countCopyRows(sqlText) {
  const counts = {};
  let table = null;
  for (const line of sqlText.split("\n")) {
    if (table === null) {
      const m = /^COPY ((?:"[^"]+"|\w+)\.(?:"[^"]+"|\w+)) \(.*\) FROM stdin;$/.exec(line);
      if (m) { table = m[1].replaceAll('"', ""); counts[table] = 0; }
    } else if (line === "\\.") table = null;
    else counts[table] += 1;
  }
  return counts;
}

/** O SQL da carga, para rodar com --single-transaction: os ajustes valem só nela. */
export function buildRestoreScript(files) {
  return [
    "set local lock_timeout = '10s';",
    "set local session_replication_role = replica;",
    "do $$ declare t record; begin for t in select tablename from pg_tables where schemaname = 'public' loop execute format('delete from public.%I', t.tablename); end loop; end $$;",
    ...files.map((file) => `\\i '${file.replaceAll("\\", "/").replaceAll("'", "''")}'`),
    "",
  ].join("\n");
}

const CONFERENCE = `
create temp table problems(item text);
do $$
declare c record; n bigint; join_sql text; notnull_sql text; top bigint; last bigint;
begin
  for c in select con.conname, con.conrelid::regclass as child, con.confrelid::regclass as parent, con.conrelid, con.confrelid, con.conkey, con.confkey
           from pg_constraint con join pg_class k on k.oid = con.conrelid join pg_namespace s on s.oid = k.relnamespace
           where con.contype = 'f' and (s.nspname = 'public' or (s.nspname = 'auth' and k.relname in ('users', 'identities', 'mfa_factors'))) loop
    select string_agg(format('p.%I = f.%I', pa.attname, ca.attname), ' and '), string_agg(format('f.%I is not null', ca.attname), ' and ')
      into join_sql, notnull_sql
      from unnest(c.conkey, c.confkey) as k(child_col, parent_col)
      join pg_attribute ca on ca.attrelid = c.conrelid and ca.attnum = k.child_col
      join pg_attribute pa on pa.attrelid = c.confrelid and pa.attnum = k.parent_col;
    execute format('select count(*) from %s f where %s and not exists (select 1 from %s p where %s)', c.child, notnull_sql, c.parent, join_sql) into n;
    if n > 0 then insert into problems values (format('%s linhas sem pai em %s (%s)', n, c.child, c.conname)); end if;
  end loop;

  select count(*) into n from (
    select o.restaurant_id from public.orders o left join public.order_counters t on t.restaurant_id = o.restaurant_id
    group by o.restaurant_id, t.last_order_number having coalesce(t.last_order_number, 0) < max(o.order_number)) x;
  if n > 0 then insert into problems values (format('%s lojas com contador de pedidos atrás do último número', n)); end if;

  for c in select s.oid::regclass as seq, t.oid::regclass as tab, a.attname
           from pg_depend d join pg_class s on s.oid = d.objid and s.relkind = 'S' join pg_class t on t.oid = d.refobjid
           join pg_namespace ns on ns.oid = t.relnamespace join pg_attribute a on a.attrelid = t.oid and a.attnum = d.refobjsubid
           where ns.nspname = 'public' and d.deptype in ('a', 'i') loop
    execute format('select max(%I) from %s', c.attname, c.tab) into top;
    execute format('select case when is_called then last_value else last_value - 1 end from %s', c.seq) into last;
    if top is not null and last < top then insert into problems values (format('sequência %s em %s, atrás do maior valor %s', c.seq, last, top)); end if;
  end loop;
end $$;
select 'PROBLEMA|' || item from problems;`;

export async function runDataRestore({
  dir, manifest, targetUrl, gpgBin, gpgHome, passphraseFile, allowRemoteRef, protectedRefs = [], pgRestoreCmd = ["pg_restore"], psqlCmd,
}) {
  const target = assertDataRestoreTarget(targetUrl, { allowRemoteRef, protectedRefs }); // antes de decifrar qualquer coisa
  if (manifest.kind !== "db") throw new Error("o manifesto não é de um backup do banco");
  const integrity = await verifyAgainstManifest(dir, manifest);
  if (!integrity.ok) throw new Error(`o arquivo não confere com o manifesto: ${integrity.reason}`);

  const psql = psqlCmd ?? siblingTool(pgRestoreCmd, "psql");
  const url = new URL(targetUrl);
  const env = { ...pgEnvFromUrl(targetUrl), PGSSLMODE: url.searchParams.get("sslmode") ?? (target.local ? "disable" : "require") };
  const query = async (sql) => (await run(psql, ["-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", sql], { env })).stdout.trim();

  if ((await query("select (select count(*) from auth.users) || ' ' || (select count(*) from public.restaurants)")) !== "0 0") {
    throw new Error("Recusado: o destino já tem contas ou lojas. Use um projeto novo, só com as migrations.");
  }

  const work = await fs.mkdtemp(path.join(os.tmpdir(), "menunext-data-restore-"));
  try {
    const plain = path.join(work, "plain.dump");
    await decryptFile(path.join(dir, manifest.file), plain, { gpgBin, homedir: gpgHome, passphraseFile });
    const parts = [];
    for (const [name, filter] of [["auth", ["-n", "auth", ...AUTH_TABLES.flatMap((t) => ["-t", t])]], ["public", ["-n", "public"]]]) {
      const file = path.join(work, `${name}.sql`);
      await run(pgRestoreCmd, ["--data-only", "--no-owner", ...filter, "-f", file, plain]);
      parts.push({ file, expected: countCopyRows(await fs.readFile(file, "utf8")) });
    }
    const expected = Object.assign({}, ...parts.map((p) => p.expected));
    if (expected["public.restaurants"] === undefined || expected["auth.users"] === undefined) throw new Error("o dump não tem os dados de public e de auth");

    const script = path.join(work, "restore.sql");
    await fs.writeFile(script, buildRestoreScript(parts.map((p) => p.file)));
    await run(psql, ["-X", "-q", "-v", "ON_ERROR_STOP=1", "--single-transaction", "-f", script], { env });
    await run(psql, ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", fileURLToPath(new URL("./post-restore.sql", import.meta.url))], { env });

    const problems = [];
    for (const [table, rows] of Object.entries(expected)) {
      const found = Number(await query(`select count(*) from ${table.split(".").map((p) => `"${p}"`).join(".")}`));
      if (found !== rows) problems.push(`${table}: ${found} linhas no destino, ${rows} no backup`);
    }
    const out = (await run(psql, ["-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", CONFERENCE], { env })).stdout;
    problems.push(...out.split("\n").filter((l) => l.startsWith("PROBLEMA|")).map((l) => l.slice(9)));
    return { ok: problems.length === 0, tables: Object.keys(expected).length, rows: Object.values(expected).reduce((a, b) => a + b, 0), problems };
  } finally {
    await removeIfExists(work);
  }
}

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : (process.argv[i + 1]?.startsWith("--") ? true : (process.argv[i + 1] ?? true));
}

async function main() {
  const dir = path.resolve(String(arg("dir") ?? process.env.BACKUP_DIR ?? "backups"));
  const manifest = await readManifest(path.resolve(dir, String(arg("manifest"))));
  const started = Date.now();
  const result = await runDataRestore({
    dir, manifest,
    targetUrl: process.env.RESTORE_DATABASE_URL,
    gpgHome: arg("gpg-home") ? String(arg("gpg-home")) : undefined,
    passphraseFile: arg("passphrase-file") ? String(arg("passphrase-file")) : undefined,
    allowRemoteRef: arg("allow-remote-ref") ? String(arg("allow-remote-ref")) : undefined,
    protectedRefs: (process.env.BACKUP_PROTECTED_REFS ?? "").split(","),
    pgRestoreCmd: splitCommand(process.env.PG_RESTORE_CMD, "pg_restore"),
    psqlCmd: process.env.PSQL_CMD ? splitCommand(process.env.PSQL_CMD, "psql") : undefined,
  });
  console.log(`[restore-data] ${result.tables} tabelas, ${result.rows} linhas, ${Date.now() - started} ms`);
  for (const p of result.problems) console.log(`[restore-data] problema: ${p}`);
  console.log(`[restore-data] ${result.ok ? "OK" : "FALHOU"}`);
  if (!result.ok) process.exitCode = 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main().catch((error) => {
    console.error(`[restore-data] ERRO: ${redact(error instanceof Error ? error.message : error)}`);
    process.exitCode = 1;
  });
}
