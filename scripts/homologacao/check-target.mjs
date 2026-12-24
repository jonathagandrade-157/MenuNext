// Portão de alvo da homologação: rode ANTES de qualquer migration, seed, reset ou teste contra um Supabase remoto.
//
//   HOMOLOG_SUPABASE_REF=<ref da homologação> node scripts/homologacao/check-target.mjs
//
// Lê as URLs do ambiente do processo (nunca de argumento de linha de comando) e só imprime refs e nomes de variáveis,
// nunca valores, senhas ou chaves. Sai com código 0 somente quando TODAS as URLs presentes apontam para o ref de
// homologação informado e nenhuma aponta para a produção. Qualquer dúvida = recusa (código 1).
//
// Homologação local (Supabase local ou PostgreSQL descartável): HOMOLOG_TARGET=local, e só hosts da própria máquina.
//
// Variáveis conferidas: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_URL, DATABASE_URL, POSTGRES_URL, POSTGRES_URL_NON_POOLING,
// POSTGRES_PRISMA_URL, SUPABASE_DB_URL. Pelo menos uma precisa existir.
import { fileURLToPath } from "node:url";

/** Ref do projeto Supabase de PRODUÇÃO do MenuNext (público: aparece na CSP do site). Nunca é alvo de homologação. */
export const PRODUCTION_SUPABASE_REFS = Object.freeze(["zsqxaxqiyqbdljsiuoho"]);

export const URL_VARIABLES = Object.freeze([
  "NEXT_PUBLIC_SUPABASE_URL",
  "SUPABASE_URL",
  "DATABASE_URL",
  "POSTGRES_URL",
  "POSTGRES_URL_NON_POOLING",
  "POSTGRES_PRISMA_URL",
  "SUPABASE_DB_URL",
]);

const REF_PATTERN = /^[a-z0-9]{20}$/;

/**
 * Ref Supabase contido numa URL de API (https://<ref>.supabase.co) ou de banco
 * (db.<ref>.supabase.co, ou usuário "postgres.<ref>" no pooler). null se não der para saber.
 */
export function supabaseRefFromUrl(raw) {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/\.+$/, "");
  let match = /^(?:db\.)?([a-z0-9]{20})\.supabase\.(?:co|com|in)$/.exec(host);
  if (match) return match[1];
  // Pooler (aws-0-<região>.pooler.supabase.com): o ref vem no usuário "postgres.<ref>".
  if (host.endsWith(".pooler.supabase.com")) {
    match = /^[a-z_]+\.([a-z0-9]{20})$/.exec(decodeURIComponent(url.username).toLowerCase());
    if (match) return match[1];
  }
  return null;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** Host de uma URL (API ou connection string), em minúsculas; null se não der para ler. */
export function hostFromUrl(raw) {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  try {
    return new URL(raw.trim()).hostname.toLowerCase().replace(/\.+$/, "") || null;
  } catch {
    return null;
  }
}

/**
 * Modo LOCAL (HOMOLOG_TARGET=local): Supabase local (supabase start) ou PostgreSQL descartável. Toda URL presente
 * precisa apontar para a própria máquina (127.0.0.1, localhost, ::1). Qualquer outro host, inclusive *.supabase.co
 * e o ref da produção, é recusado. Não aceita misturar com HOMOLOG_SUPABASE_REF.
 */
function evaluateLocalTarget(env) {
  const lines = [];
  if (String(env.HOMOLOG_SUPABASE_REF ?? "").trim() !== "") {
    return { ok: false, lines: ["RECUSADO: HOMOLOG_TARGET=local não pode vir junto com HOMOLOG_SUPABASE_REF."] };
  }
  let present = 0;
  let ok = true;
  for (const name of URL_VARIABLES) {
    const value = env[name];
    if (value === undefined || String(value).trim() === "") continue;
    present += 1;
    const ref = supabaseRefFromUrl(String(value));
    const host = hostFromUrl(String(value));
    if (ref && PRODUCTION_SUPABASE_REFS.includes(ref)) {
      ok = false;
      lines.push(`RECUSADO: ${name} aponta para a PRODUÇÃO (${ref}).`);
    } else if (!host || !LOOPBACK_HOSTS.has(host)) {
      ok = false;
      lines.push(`RECUSADO: ${name} aponta para ${host ?? "um host ilegível"}; no modo local só 127.0.0.1, localhost ou ::1.`);
    } else {
      lines.push(`ok: ${name} -> ${host} (local)`);
    }
  }
  if (present === 0) {
    return { ok: false, lines: ["RECUSADO: nenhuma URL do Supabase/Postgres no ambiente; nada a conferir."] };
  }
  if (ok) lines.push("ALVO CONFIRMADO: homologação LOCAL. No psql, rode antes do seed: set menunext.homologacao = 'confirmada';");
  return { ok, lines };
}

/** Decide sem efeitos colaterais. Devolve { ok, lines, mode } com mensagens sem valores secretos. */
export function evaluateTarget(env) {
  const target = String(env.HOMOLOG_TARGET ?? "").trim().toLowerCase();
  if (target === "local") return { ...evaluateLocalTarget(env), mode: "local" };
  if (target !== "" && target !== "hosted") {
    return { ok: false, lines: [`RECUSADO: HOMOLOG_TARGET desconhecido (${target}); use "local" ou deixe vazio.`], mode: null };
  }
  return { ...evaluateHostedTarget(env), mode: "hosted" };
}

function evaluateHostedTarget(env) {
  const lines = [];
  const expected = String(env.HOMOLOG_SUPABASE_REF ?? "").trim().toLowerCase();
  if (!REF_PATTERN.test(expected)) {
    return { ok: false, lines: ["RECUSADO: defina HOMOLOG_SUPABASE_REF com o ref (20 caracteres) do projeto de homologação."] };
  }
  if (PRODUCTION_SUPABASE_REFS.includes(expected)) {
    return { ok: false, lines: ["RECUSADO: HOMOLOG_SUPABASE_REF é o ref da PRODUÇÃO."] };
  }
  let present = 0;
  let ok = true;
  for (const name of URL_VARIABLES) {
    const value = env[name];
    if (value === undefined || String(value).trim() === "") continue;
    present += 1;
    const ref = supabaseRefFromUrl(String(value));
    if (ref === null) {
      ok = false;
      lines.push(`RECUSADO: ${name} não aponta para um projeto Supabase reconhecível.`);
    } else if (PRODUCTION_SUPABASE_REFS.includes(ref)) {
      ok = false;
      lines.push(`RECUSADO: ${name} aponta para a PRODUÇÃO (${ref}).`);
    } else if (ref !== expected) {
      ok = false;
      lines.push(`RECUSADO: ${name} aponta para ${ref}, não para a homologação ${expected}.`);
    } else {
      lines.push(`ok: ${name} -> ${ref}`);
    }
  }
  if (present === 0) {
    return { ok: false, lines: ["RECUSADO: nenhuma URL do Supabase/Postgres no ambiente; nada a conferir."] };
  }
  if (ok) lines.push(`ALVO CONFIRMADO: homologação ${expected}. No psql, rode antes do seed: set menunext.homologacao = 'confirmada';`);
  return { ok, lines };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { ok, lines } = evaluateTarget(process.env);
  for (const line of lines) console.log(line);
  process.exitCode = ok ? 0 : 1;
}
