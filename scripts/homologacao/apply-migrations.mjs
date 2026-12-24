// Aplica supabase/migrations/*.sql, em ordem de nome, num Supabase de HOMOLOGAÇÃO RECÉM-CRIADO. NUNCA na produção.
//
//   HOMOLOG_SUPABASE_REF=<ref> DATABASE_URL=<connection string da homologação> \
//   node scripts/homologacao/apply-migrations.mjs                 # simulação: lista o que aplicaria
//   node scripts/homologacao/apply-migrations.mjs --apply         # aplica
//   node scripts/homologacao/apply-migrations.mjs --apply --with-pending   # + supabase/pending/*.sql no fim
//   HOMOLOG_TARGET=local DATABASE_URL=<127.0.0.1> node scripts/homologacao/apply-migrations.mjs --apply --only-pending
//     # só supabase/pending/*.sql, num banco local que já tem as migrations (o `supabase start` aplica supabase/migrations)
//
// Regras:
//   - passa pelo portão de check-target.mjs (todas as URLs no ambiente precisam ser da homologação);
//   - cada arquivo roda com psql --single-transaction e ON_ERROR_STOP: falhou, para ali, sem aplicar o resto;
//   - recusa se o banco já tem public.restaurants (não é um banco novo); para retomar depois de uma falha, use
//     --resume-from=<arquivo.sql> (o arquivo que falhou), conferindo antes o que já foi aplicado;
//   - não usa `supabase db push`: o histórico de versões da produção é outro (docs/migrations-reconciliacao.md) e a
//     homologação não deve gravar um histórico que pareça o da produção.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateTarget } from "./check-target.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export function listMigrationFiles(root = ROOT, withPending = false) {
  const sqlIn = (dir) =>
    fs.existsSync(path.join(root, dir))
      ? fs.readdirSync(path.join(root, dir)).filter((f) => f.endsWith(".sql")).sort().map((f) => `${dir}/${f}`)
      : [];
  return [...sqlIn("supabase/migrations"), ...(withPending ? sqlIn("supabase/pending") : [])];
}

/** Decide sem efeitos colaterais quais arquivos aplicar, ou por que recusar. */
export function planMigrations(env, files, { resumeFrom = null } = {}) {
  const gate = evaluateTarget(env);
  const lines = [...gate.lines];
  if (!gate.ok) return { ok: false, lines, files: [] };
  if (!env.DATABASE_URL) return { ok: false, lines: [...lines, "RECUSADO: defina DATABASE_URL (da homologação)."], files: [] };
  if (files.length === 0) return { ok: false, lines: [...lines, "RECUSADO: nenhuma migration encontrada."], files: [] };
  let selected = files;
  if (resumeFrom) {
    const index = files.findIndex((f) => path.basename(f) === resumeFrom);
    if (index < 0) return { ok: false, lines: [...lines, `RECUSADO: --resume-from=${resumeFrom} não existe.`], files: [] };
    selected = files.slice(index);
  }
  return { ok: true, lines, files: selected };
}

function psql(env, args) {
  return spawnSync("psql", [env.DATABASE_URL, "-X", "-q", "-v", "ON_ERROR_STOP=1", ...args], { encoding: "utf8" });
}

function main() {
  const apply = process.argv.includes("--apply");
  const resumeArg = process.argv.find((a) => a.startsWith("--resume-from="));
  const resumeFrom = resumeArg ? resumeArg.slice("--resume-from=".length) : null;
  const onlyPending = process.argv.includes("--only-pending");
  const files = onlyPending
    ? listMigrationFiles(ROOT, true).filter((f) => f.startsWith("supabase/pending/"))
    : listMigrationFiles(ROOT, process.argv.includes("--with-pending"));
  const plan = planMigrations(process.env, files, { resumeFrom });
  for (const line of plan.lines) console.log(line);
  if (!plan.ok) {
    process.exitCode = 1;
    return;
  }
  if (onlyPending) {
    // Só as pendentes, num banco que JÁ tem as migrations da produção (ex.: Supabase local depois do `supabase start`).
    const probe = psql(process.env, ["-tA", "-c", "select to_regclass('public.restaurants') is not null"]);
    if (probe.status !== 0 || probe.stdout.trim() !== "t") {
      console.log("RECUSADO: --only-pending exige um banco com as migrations de supabase/migrations já aplicadas.");
      process.exitCode = 1;
      return;
    }
  } else if (!resumeFrom) {
    const probe = psql(process.env, ["-tA", "-c", "select to_regclass('public.restaurants') is not null"]);
    if (probe.status !== 0) {
      console.log("RECUSADO: não consegui consultar o banco (confira DATABASE_URL e a rede).");
      process.exitCode = 1;
      return;
    }
    if (probe.stdout.trim() === "t") {
      console.log("RECUSADO: o banco já tem public.restaurants; não é um banco novo. Use --resume-from=<arquivo> conscientemente.");
      process.exitCode = 1;
      return;
    }
  }
  for (const file of plan.files) {
    if (!apply) {
      console.log(`simulação: aplicaria ${file}`);
      continue;
    }
    const result = psql(process.env, ["--single-transaction", "-f", path.join(ROOT, file)]);
    if (result.status !== 0) {
      console.log(`FALHOU em ${file}; nada deste arquivo ficou aplicado. Saída do psql (sem o ambiente):`);
      console.log(String(result.stderr || "").slice(-4000));
      console.log(`Corrija e retome com --resume-from=${path.basename(file)}`);
      process.exitCode = 1;
      return;
    }
    console.log(`aplicada: ${file}`);
  }
  console.log(apply ? `OK: ${plan.files.length} arquivo(s) aplicados.` : "Nada foi aplicado. Repita com --apply depois de conferir o alvo.");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
