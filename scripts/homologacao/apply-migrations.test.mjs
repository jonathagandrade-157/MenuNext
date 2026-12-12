import { describe, expect, it } from "vitest";
import { listMigrationFiles, planMigrations } from "./apply-migrations.mjs";

const HOMOLOG = "abcdefghijklmnopqrst";
const PROD = "zsqxaxqiyqbdljsiuoho";
const env = {
  HOMOLOG_SUPABASE_REF: HOMOLOG,
  DATABASE_URL: `postgresql://postgres:x@db.${HOMOLOG}.supabase.co:5432/postgres`,
};

describe("listMigrationFiles", () => {
  it("lista as migrations do repositório em ordem e só inclui as pendentes quando pedido", () => {
    const files = listMigrationFiles();
    expect(files.length).toBeGreaterThan(0);
    expect([...files].sort()).toEqual(files);
    expect(files.every((f) => f.startsWith("supabase/migrations/"))).toBe(true);
    const withPending = listMigrationFiles(undefined, true);
    expect(withPending.slice(0, files.length)).toEqual(files);
    const pending = withPending.slice(files.length);
    expect(pending.every((f) => f.startsWith("supabase/pending/"))).toBe(true);
    expect([...pending].sort()).toEqual(pending);
    expect(pending[0]).toBe("supabase/pending/20261212000000_store_open_hours_parity.sql");
  });
});

describe("planMigrations", () => {
  const files = ["supabase/migrations/a.sql", "supabase/migrations/b.sql", "supabase/migrations/c.sql"];

  it("aceita a homologação e respeita --resume-from", () => {
    expect(planMigrations(env, files).files).toEqual(files);
    expect(planMigrations(env, files, { resumeFrom: "b.sql" }).files).toEqual(files.slice(1));
    expect(planMigrations(env, files, { resumeFrom: "x.sql" }).ok).toBe(false);
  });

  it("recusa a produção, ausência de DATABASE_URL e lista vazia", () => {
    expect(planMigrations({ ...env, DATABASE_URL: `postgresql://postgres:x@db.${PROD}.supabase.co:5432/postgres` }, files).ok).toBe(false);
    expect(planMigrations({ HOMOLOG_SUPABASE_REF: HOMOLOG, NEXT_PUBLIC_SUPABASE_URL: `https://${HOMOLOG}.supabase.co` }, files).ok).toBe(false);
    expect(planMigrations(env, []).ok).toBe(false);
  });
});
