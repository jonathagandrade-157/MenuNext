import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { evaluateSourceRole } from "./backup-db.mjs";
import { assertStorageTarget } from "./restore-storage.mjs";
import { assertDataRestoreTarget, buildRestoreScript, countCopyRows } from "./restore-data.mjs";
import { syncExternal } from "./sync-external.mjs";
import { backupStamp, buildManifest, sha256File, writeManifest } from "./lib.mjs";

describe("defesas de backup revisadas na nuvem", () => {
  it.each([
    "backup_ro|f|f|f|f|t|on|NaN|0",
    "backup_ro|f|f|f|f|t|on|-1|0",
    "backup_ro|f|f|f|f|t|on||0",
    "backup_ro|?|f|f|f|t|on|0|0",
    "|f|f|f|f|t|on|0|0",
  ])("recusa resposta malformada da sonda: %s", (line) => {
    expect(evaluateSourceRole(line).ok).toBe(false);
  });

  const ref = "abcdefghijklmnopqrst";
  it.each([
    `http://${ref}.supabase.co`,
    `https://${ref}.supabase.co:8443`,
    `https://user:password@${ref}.supabase.co`,
    `https://${ref}.supabase.co/other-project`,
    `https://${ref}.supabase.co?redirect=other`,
  ])("recusa destino remoto inseguro antes de usar credenciais: %s", (url) => {
    expect(() => assertStorageTarget(url, { allowRemoteRef: ref })).toThrow(/Recusado/);
  });

  it("aceita HTTPS remoto confirmado e loopback IPv4/IPv6", () => {
    expect(assertStorageTarget(`https://${ref}.supabase.co`, { allowRemoteRef: ref })).toEqual({ local: false, ref });
    expect(assertStorageTarget("http://127.0.0.1:54321")).toEqual({ local: true });
    expect(assertStorageTarget("http://[::1]:54321")).toEqual({ local: true });
  });

  it("preserva copias antigas quando a sincronizacao encontra um arquivo corrompido", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "menunext-retention-safety-"));
    try {
      const src = path.join(root, "src");
      const dest = path.join(root, "dest");
      await fs.mkdir(src);
      await fs.mkdir(dest);
      const oldNames = [];
      for (const date of ["2026-01-01T00:00:00Z", "2026-01-02T00:00:00Z"]) {
        const name = `menunext-db-${backupStamp(new Date(date))}.dump.gpg`;
        oldNames.push(name);
        await fs.writeFile(path.join(dest, name), "cifrado-sintetico");
      }
      const name = "menunext-db-20261105T000000Z.dump.gpg";
      await fs.writeFile(path.join(src, name), "cifrado-sintetico");
      await writeManifest(src, buildManifest({ kind: "db", file: name, bytes: 17, sha256: await sha256File(path.join(src, name)) }));
      await fs.writeFile(path.join(src, name), "corrompido");
      const result = await syncExternal({ srcDir: src, destDir: dest, allowSameVolume: true, now: new Date("2026-11-05T12:00:00Z") });
      expect(result.failed).toHaveLength(1);
      expect(result.pruned).toEqual([]);
      expect(await fs.readdir(dest)).toEqual(oldNames);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

describe("restauração só dos dados", () => {
  const ref = "abcdefghijklmnopqrst";
  const direto = `postgresql://postgres:x@db.${ref}.supabase.co:5432/postgres`;
  const pooler = `postgresql://postgres.${ref}:x@aws-0-sa-east-1.pooler.supabase.com:5432/postgres`;

  it("só aceita banco local ou projeto confirmado pelo identificador", () => {
    expect(assertDataRestoreTarget("postgresql://postgres:x@127.0.0.1:54322/postgres")).toEqual({ local: true });
    for (const url of [direto, pooler]) {
      expect(() => assertDataRestoreTarget(url)).toThrow(/Recusado/);
      expect(() => assertDataRestoreTarget(url, { allowRemoteRef: "outro" })).toThrow(/Recusado/);
      expect(assertDataRestoreTarget(url, { allowRemoteRef: ref })).toEqual({ local: false, ref });
    }
  });

  it("recusa a produção, outro servidor e parâmetro que troca o destino", () => {
    expect(() => assertDataRestoreTarget(pooler, { allowRemoteRef: ref, protectedRefs: [` ${ref.toUpperCase()} `] })).toThrow(/PROTECTED/);
    expect(() => assertDataRestoreTarget("postgresql://postgres:x@banco.example.com:5432/postgres", { allowRemoteRef: ref })).toThrow(/Recusado/);
    expect(() => assertDataRestoreTarget("postgresql://postgres:x@127.0.0.1:5432/postgres?host=db.outro.co")).toThrow(/sslmode/);
  });

  it("recusa o pooler em modo transação (porta 6543), que não guarda o que se ajusta na sessão", () => {
    for (const url of [pooler, direto].map((u) => u.replace(":5432/", ":6543/"))) {
      expect(() => assertDataRestoreTarget(url, { allowRemoteRef: ref })).toThrow(/6543/);
    }
  });

  it("os ajustes da carga valem só na transação", () => {
    const script = buildRestoreScript(["/tmp/a'b.sql"]);
    expect(script.match(/^set .*$/gm)).toEqual(["set local lock_timeout = '10s';", "set local session_replication_role = replica;"]);
    expect(script).toContain("\\i '/tmp/a''b.sql'");
  });

  it("conta as linhas de cada bloco COPY, inclusive vazio e com nome entre aspas", () => {
    const sql = ['COPY public.a (id) FROM stdin;', "1", "2", "\\.", 'COPY auth."users" (id) FROM stdin;', "\\.", "SELECT 1;"].join("\n");
    expect(countCopyRows(sql)).toEqual({ "public.a": 2, "auth.users": 0 });
  });
});
