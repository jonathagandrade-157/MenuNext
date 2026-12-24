// Rollback das migrations pendentes, só no Supabase LOCAL.
//
//   node scripts/homologacao/rollback.mjs gerar      # reset, aplica uma a uma e (re)escreve supabase/pending/rollback/
//   node scripts/homologacao/rollback.mjs conferir   # reset, aplica tudo, desfaz na ordem inversa e compara o pg_dump
//   node scripts/homologacao/rollback.mjs desfazer   # só desfaz, no banco como está (ensaio COM dados)
//
// "gerar" e "conferir" apagam o banco local. Cada `.down.sql` é a diferença do catálogo antes/depois da pendente; a
// prova independente é o `pg_dump` do schema public voltar a ser igual ao de antes de cada uma.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { localEnv } from "./local-supabase.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PENDING = path.join(ROOT, "supabase/pending");
const DOWN = path.join(PENDING, "rollback");
const CONTAINER = "supabase_db_menunext-local";
const API_ROLES = ["public", "anon", "authenticated", "service_role"];

const SNAPSHOT = `
set search_path = '';
with rel as (
  select c.oid, format('%I.%I', n.nspname, c.relname) as name, c.relrowsecurity, c.relforcerowsecurity, c.relacl
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r'
), acl as (
  -- (objeto, lista de [papel, privilégio]); o dono fica de fora
  select 'table:' || r.name as key, coalesce(a.grantee::regrole::text, '') as grantee, a.privilege_type as priv, a.grantee as oid
    from rel r cross join lateral pg_catalog.aclexplode(r.relacl) a
  union all
  select 'column:' || r.name || '.' || att.attname, a.grantee::regrole::text, a.privilege_type, a.grantee
    from rel r join pg_catalog.pg_attribute att on att.attrelid = r.oid and att.attnum > 0 and not att.attisdropped
    cross join lateral pg_catalog.aclexplode(att.attacl) a
  union all
  select 'function:' || p.oid::regprocedure::text, a.grantee::regrole::text, a.privilege_type, a.grantee
    from pg_catalog.pg_proc p
    cross join lateral pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
   where p.pronamespace = 'public'::regnamespace and a.grantee <> p.proowner
), grants as (
  select key, jsonb_agg(jsonb_build_array(case when oid = 0 then 'public' else grantee end, priv)
                        order by case when oid = 0 then 'public' else grantee end, priv) as list
    from acl where grantee <> 'postgres' group by key
), obj as (
  select 'table:' || name as key,
         jsonb_build_object('table', name, 'rls', relrowsecurity, 'force', relforcerowsecurity) as val
    from rel
  union all
  select 'column:' || r.name || '.' || a.attname,
         jsonb_build_object('table', r.name, 'name', quote_ident(a.attname), 'type', pg_catalog.format_type(a.atttypid, a.atttypmod),
                            'notnull', a.attnotnull, 'default', pg_catalog.pg_get_expr(d.adbin, d.adrelid))
    from rel r join pg_catalog.pg_attribute a on a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped
    left join pg_catalog.pg_attrdef d on d.adrelid = r.oid and d.adnum = a.attnum
  union all
  select 'constraint:' || r.name || '.' || k.conname,
         jsonb_build_object('table', r.name, 'name', quote_ident(k.conname), 'type', k.contype, 'def', pg_catalog.pg_get_constraintdef(k.oid))
    from rel r join pg_catalog.pg_constraint k on k.conrelid = r.oid
  union all
  select 'index:' || format('%I', i.relname),
         jsonb_build_object('table', r.name, 'name', format('public.%I', i.relname), 'def', pg_catalog.pg_get_indexdef(i.oid))
    from rel r join pg_catalog.pg_index x on x.indrelid = r.oid join pg_catalog.pg_class i on i.oid = x.indexrelid
   where not exists (select 1 from pg_catalog.pg_constraint k where k.conindid = x.indexrelid and k.conrelid = r.oid)
  union all
  select 'function:' || p.oid::regprocedure::text,
         jsonb_build_object('name', p.oid::regprocedure::text, 'def', pg_catalog.pg_get_functiondef(p.oid),
                            'result', pg_catalog.pg_get_function_result(p.oid))
    from pg_catalog.pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
  union all
  select 'trigger:' || r.name || '.' || t.tgname,
         jsonb_build_object('table', r.name, 'name', quote_ident(t.tgname), 'def', pg_catalog.pg_get_triggerdef(t.oid), 'enabled', t.tgenabled)
    from rel r join pg_catalog.pg_trigger t on t.tgrelid = r.oid and not t.tgisinternal
  union all
  select 'policy:' || r.name || '.' || p.polname,
         jsonb_build_object('table', r.name, 'name', quote_ident(p.polname), 'def',
           format('create policy %I on %s as %s for %s to %s%s%s', p.polname, r.name,
             case when p.polpermissive then 'permissive' else 'restrictive' end,
             case p.polcmd when 'r' then 'select' when 'a' then 'insert' when 'w' then 'update' when 'd' then 'delete' else 'all' end,
             (select string_agg(case when x = 0 then 'public' else x::regrole::text end, ', ') from unnest(p.polroles) x),
             ' using (' || pg_catalog.pg_get_expr(p.polqual, p.polrelid) || ')',
             ' with check (' || pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid) || ')'))
    from rel r join pg_catalog.pg_policy p on p.polrelid = r.oid
)
select jsonb_object_agg(o.key, o.val || jsonb_build_object('grants', coalesce(g.list, '[]'::jsonb)))
  from obj o left join grants g using (key);
`;

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const body = ({ grants, ...rest }) => rest; // eslint-disable-line @typescript-eslint/no-unused-vars

/** SQL que leva o catálogo de `after` de volta a `before`. */
export function downSql(before, after) {
  const of = (kind, map) => Object.keys(map).filter((k) => k.startsWith(`${kind}:`)).sort();
  const added = (kind) => of(kind, after).filter((k) => !(k in before));
  const removed = (kind) => of(kind, before).filter((k) => !(k in after));
  const changed = (kind) => of(kind, before).filter((k) => k in after && !same(body(before[k]), body(after[k])));
  const out = [];
  const lost = [];
  const newTables = new Set(added("table").map((k) => after[k].table));

  for (const k of [...added("policy"), ...changed("policy")]) out.push(`drop policy ${after[k].name} on ${after[k].table};`);
  for (const k of [...added("trigger"), ...changed("trigger")]) out.push(`drop trigger ${after[k].name} on ${after[k].table};`);
  for (const k of [...added("index"), ...changed("index")]) if (!newTables.has(after[k].table)) out.push(`drop index ${after[k].name};`);
  const dropConstraints = [...added("constraint"), ...changed("constraint")];
  const foreignFirst = (a, b) => (after[b].type === "f") - (after[a].type === "f");
  for (const k of dropConstraints.sort(foreignFirst)) {
    const c = after[k];
    if (!newTables.has(c.table) || c.type === "f") out.push(`alter table ${c.table} drop constraint ${c.name};`);
  }
  for (const k of changed("column")) {
    const [b, a] = [before[k], after[k]];
    if (b.type !== a.type) throw new Error(`mudança de tipo não tratada: ${k}`);
    const alter = `alter table ${b.table} alter column ${b.name}`;
    if (b.default !== a.default) out.push(b.default === null ? `${alter} drop default;` : `${alter} set default ${b.default};`);
    if (b.notnull !== a.notnull) out.push(`${alter} ${b.notnull ? "set" : "drop"} not null;`);
  }
  for (const k of added("column")) {
    if (newTables.has(after[k].table)) continue;
    out.push(`alter table ${after[k].table} drop column ${after[k].name};`);
    lost.push(`coluna ${after[k].table}.${after[k].name}`);
  }
  const retyped = changed("function").filter((k) => before[k].result !== after[k].result);
  const functions = [...added("function"), ...retyped];
  // Função que recebe ou devolve o tipo de uma tabela nova cai antes dela; as demais, depois (um default da tabela pode usá-las).
  const usesNewTable = (k) => [...newTables].some((t) => new RegExp(`\\b${t.replace(".", "\\.")}\\b`).test(`${after[k].name} ${after[k].result}`));
  for (const k of functions.filter(usesNewTable)) out.push(`drop function ${after[k].name};`);
  for (const table of [...newTables].sort()) {
    out.push(`drop table ${table};`);
    lost.push(`tabela ${table}`);
  }
  for (const k of functions.filter((k) => !usesNewTable(k))) out.push(`drop function ${after[k].name};`);
  for (const k of [...removed("function"), ...changed("function")]) out.push(`${before[k].def.trimEnd()};`);
  if (removed("table").length) throw new Error(`tabela removida não tratada: ${removed("table").join(", ")}`);
  for (const k of removed("column")) {
    const c = before[k];
    out.push(`alter table ${c.table} add column ${c.name} ${c.type}${c.default === null ? "" : ` default ${c.default}`}${c.notnull ? " not null" : ""};`);
  }
  for (const k of [...removed("constraint"), ...changed("constraint")]) {
    const c = before[k];
    const add = `alter table ${c.table} add constraint ${c.name} ${c.def}`;
    if (!["c", "f"].includes(c.type) || c.def.endsWith("NOT VALID")) {
      out.push(`${add};`);
      continue;
    }
    // Linhas criadas com a regra nova não podem impedir a volta: a restrição vale daqui em diante e só é validada se der.
    out.push(`${add} not valid;`);
    out.push(`do $v$ begin alter table ${c.table} validate constraint ${c.name};\nexception when check_violation or foreign_key_violation then raise notice 'restrição ${c.name} ficou NOT VALID: há linhas criadas com a regra nova'; end $v$;`);
  }
  for (const k of [...removed("index"), ...changed("index")]) out.push(`${before[k].def};`);
  for (const k of [...removed("trigger"), ...changed("trigger")]) {
    out.push(`${before[k].def};`);
    if (before[k].enabled === "D") out.push(`alter table ${before[k].table} disable trigger ${before[k].name};`);
  }
  for (const k of [...removed("policy"), ...changed("policy")]) out.push(`${before[k].def};`);

  for (const k of of("table", before)) {
    const [b, a] = [before[k], after[k] ?? {}];
    if (b.rls !== a.rls) out.push(`alter table ${b.table} ${b.rls ? "enable" : "disable"} row level security;`);
    if (b.force !== a.force) out.push(`alter table ${b.table} ${b.force ? "force" : "no force"} row level security;`);
  }
  for (const k of Object.keys(before).sort()) {
    const [kind] = k.split(":", 1);
    if (!["table", "column", "function"].includes(kind)) continue;
    const recreated = !(k in after) || retyped.includes(k);
    if (!recreated && same(before[k].grants, after[k].grants)) continue;
    const roles = [...new Set([...API_ROLES, ...before[k].grants.map((g) => g[0]), ...(after[k]?.grants ?? []).map((g) => g[0])])];
    const target = kind === "function" ? `function ${before[k].name}` : `table ${before[k].table}`;
    const column = kind === "column" ? ` (${before[k].name})` : "";
    out.push(`revoke all${column} on ${target} from ${roles.join(", ")};`);
    for (const [role, priv] of before[k].grants) out.push(`grant ${priv.toLowerCase()}${column} on ${target} to ${role};`);
  }
  return { statements: out, lost };
}

// Só funções e permissões: aplicar de novo dá o mesmo resultado. Restrições, colunas e tabelas não entram nessa conta.
const REPEATABLE = /^(drop function|create or replace function|revoke|grant)\b/i;

function render(name, { statements, lost }) {
  const repeatable = statements.every((s) => REPEATABLE.test(s));
  const lines = repeatable ? statements.map((s) => s.replace(/^drop function /, "drop function if exists ")) : statements;
  return [
    `-- Rollback de supabase/pending/${name}`,
    "-- Gerado por scripts/homologacao/rollback.mjs e conferido no banco local. Aplicar na ordem INVERSA das pendentes,",
    "-- numa transação, depois de voltar o aplicativo à versão anterior. Exige backup confirmado.",
    lost.length ? `-- APAGA DADOS: ${lost.join(", ")}.` : "-- Não remove tabelas nem colunas.",
    repeatable ? "-- Pode ser aplicado mais de uma vez." : "-- Aplicar uma única vez.",
    "",
    "set local check_function_bodies = off;",
    "set local search_path = '';",
    "",
    ...lines,
    "",
  ].join("\n");
}

function run(env, args, label) {
  const r = spawnSync("psql", [env.DATABASE_URL, "-X", "-q", "-v", "ON_ERROR_STOP=1", ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${label} falhou:\n${r.stderr.slice(-2000)}`);
  return r;
}

const snapshot = (env) => JSON.parse(run(env, ["-tA", "-c", SNAPSHOT], "leitura do catálogo").stdout.trim().split("\n").pop());

/** pg_dump do schema public, sem comentários e ordenado por linha (a ordem de GRANT/constraint não é semântica). */
function dump() {
  return execFileSync("docker", ["exec", CONTAINER, "pg_dump", "-U", "postgres", "-d", "postgres", "--schema-only", "--schema=public"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\n")
    .map((l) => l.trim().replace(/,$/, ""))
    .filter((l) => l && !l.startsWith("--") && !l.startsWith("\\"))
    .sort()
    .join("\n");
}

function difference(a, b) {
  const count = (text) => text.split("\n").reduce((m, l) => m.set(l, (m.get(l) ?? 0) + 1), new Map());
  const [x, y] = [count(a), count(b)];
  const only = (p, q) => [...p].filter(([l, n]) => n > (q.get(l) ?? 0)).map(([l]) => l);
  return [...only(x, y).map((l) => `faltou: ${l}`), ...only(y, x).map((l) => `sobrou: ${l}`)].slice(0, 20).join("\n");
}

const pendingFiles = () => fs.readdirSync(PENDING).filter((f) => f.endsWith(".sql")).sort();
const downFile = (name) => path.join(DOWN, name.replace(/\.sql$/, ".down.sql"));
const apply = (env, file) => run(env, ["--single-transaction", "-f", file], path.basename(file));

function reset() {
  execFileSync("node", [path.join(ROOT, "scripts/homologacao/local-supabase.mjs"), "reset", "--confirm-reset"], { cwd: ROOT, stdio: "ignore" });
}

function undo(env, names, expected) {
  for (const name of [...names].reverse()) {
    const r = apply(env, downFile(name));
    for (const line of r.stderr.split("\n")) if (line.includes("NOTICE")) console.log(line.replace(/^.*NOTICE:\s*/, "aviso: "));
    if (expected) {
      const now = dump();
      if (now !== expected.get(name)) throw new Error(`rollback de ${name} não restaurou o schema:\n${difference(expected.get(name), now)}`);
    }
    console.log(`desfeita: ${name}`);
  }
}

function main(command) {
  if (!["gerar", "conferir", "desfazer"].includes(command)) throw new Error("uso: rollback.mjs gerar|conferir|desfazer");
  const env = localEnv();
  const names = pendingFiles();
  if (command === "desfazer") {
    undo(env, names);
    run(env, ["-c", "drop schema if exists homologacao_local cascade"], "limpeza do registro");
    return;
  }
  reset();
  const before = new Map();
  let snap = snapshot(env);
  if (command === "gerar") fs.mkdirSync(DOWN, { recursive: true });
  for (const name of names) {
    before.set(name, dump());
    apply(env, path.join(PENDING, name));
    if (command !== "gerar") continue;
    const next = snapshot(env);
    fs.writeFileSync(downFile(name), render(name, downSql(snap, next)));
    snap = next;
  }
  const full = dump();
  undo(env, names, before);
  for (const name of names) apply(env, path.join(PENDING, name));
  if (dump() !== full) throw new Error(`reaplicar depois do rollback não chegou ao mesmo schema:\n${difference(full, dump())}`);
  console.log(`ROLLBACK: OK | ${names.length} pendentes desfeitas uma a uma, schema idêntico em cada passo, e reaplicadas`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv[2]);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
