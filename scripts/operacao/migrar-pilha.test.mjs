// JON-121: o que cada "desfazer" do migrar-pilha.sh executa. O psql é substituído por um que só registra os arquivos;
// todas as versões aparecem como aplicadas.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "migrar-pilha-"));
const LOG = path.join(dir, "arquivos.log");
fs.writeFileSync(
  path.join(dir, "psql"),
  `#!/usr/bin/env bash
for arg in "$@"; do
  case "$arg" in
    *"select 1 from supabase_migrations"*) echo 1 ;;
    *.down.sql) basename "$arg" .down.sql >> "${LOG}" ;;
  esac
done
`,
  { mode: 0o755 },
);
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const desfazer = (alvo) => {
  fs.writeFileSync(LOG, "");
  execFileSync("bash", ["scripts/operacao/migrar-pilha.sh", "desfazer", alvo], {
    cwd: ROOT,
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, DATABASE_URL: "postgresql://postgres@127.0.0.1:1/postgres" },
    stdio: "pipe",
  });
  return fs.readFileSync(LOG, "utf8").split("\n").filter(Boolean).map((nome) => nome.split("_")[0]);
};

const REVOGACAO_DO_CHECKOUT = "20261212090000";
const RESTANTES = ["20270108000000", "20270105000000", "20270104000000", "20261212095000", REVOGACAO_DO_CHECKOUT];

describe("migrar-pilha.sh desfazer", () => {
  it("restantes: desfaz as cinco (só para voltar ao app atual, que usa o acesso antigo)", () => {
    expect(desfazer("restantes")).toEqual(RESTANTES);
  });

  it("restantes-app-novo: não devolve o acesso direto às funções do checkout", () => {
    expect(desfazer("restantes-app-novo")).toEqual(RESTANTES.filter((v) => v !== REVOGACAO_DO_CHECKOUT));
  });
});
