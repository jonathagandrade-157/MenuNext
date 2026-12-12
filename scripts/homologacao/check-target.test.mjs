import { describe, expect, it } from "vitest";
import { evaluateTarget, supabaseRefFromUrl } from "./check-target.mjs";

const HOMOLOG = "abcdefghijklmnopqrst";
const PROD = "zsqxaxqiyqbdljsiuoho";
const OTHER = "qwertyuiopasdfghjklz";

describe("supabaseRefFromUrl", () => {
  it("reconhece URL da API, host do banco e usuário do pooler", () => {
    expect(supabaseRefFromUrl(`https://${HOMOLOG}.supabase.co`)).toBe(HOMOLOG);
    expect(supabaseRefFromUrl(`https://${HOMOLOG.toUpperCase()}.supabase.co./`)).toBe(HOMOLOG);
    expect(supabaseRefFromUrl(`postgresql://postgres:x@db.${HOMOLOG}.supabase.co:5432/postgres`)).toBe(HOMOLOG);
    expect(supabaseRefFromUrl(`postgres://postgres.${HOMOLOG}:x@aws-0-us-east-1.pooler.supabase.com:6543/postgres`)).toBe(HOMOLOG);
  });

  it("devolve null para o que não identifica um projeto", () => {
    expect(supabaseRefFromUrl("https://placeholder.supabase.co")).toBeNull();
    expect(supabaseRefFromUrl("postgres://localhost:5432/postgres")).toBeNull();
    expect(supabaseRefFromUrl("não é url")).toBeNull();
    expect(supabaseRefFromUrl("")).toBeNull();
  });
});

describe("evaluateTarget", () => {
  it("aceita quando todas as URLs presentes são da homologação", () => {
    const r = evaluateTarget({
      HOMOLOG_SUPABASE_REF: HOMOLOG,
      NEXT_PUBLIC_SUPABASE_URL: `https://${HOMOLOG}.supabase.co`,
      DATABASE_URL: `postgresql://postgres:segredo@db.${HOMOLOG}.supabase.co:5432/postgres`,
    });
    expect(r.ok).toBe(true);
    expect(r.lines.join("\n")).not.toContain("segredo");
  });

  it("recusa se qualquer URL for da produção, mesmo com as outras certas", () => {
    const r = evaluateTarget({
      HOMOLOG_SUPABASE_REF: HOMOLOG,
      NEXT_PUBLIC_SUPABASE_URL: `https://${HOMOLOG}.supabase.co`,
      POSTGRES_URL: `postgres://postgres.${PROD}:segredo@aws-0-us-east-1.pooler.supabase.com:6543/postgres`,
    });
    expect(r.ok).toBe(false);
    expect(r.lines.join("\n")).toContain("PRODUÇÃO");
    expect(r.lines.join("\n")).not.toContain("segredo");
  });

  it("recusa ref de outro projeto, URL irreconhecível, ref ausente ou ref da produção como homologação", () => {
    expect(evaluateTarget({ HOMOLOG_SUPABASE_REF: HOMOLOG, SUPABASE_URL: `https://${OTHER}.supabase.co` }).ok).toBe(false);
    expect(evaluateTarget({ HOMOLOG_SUPABASE_REF: HOMOLOG, DATABASE_URL: "postgres://localhost/postgres" }).ok).toBe(false);
    expect(evaluateTarget({ NEXT_PUBLIC_SUPABASE_URL: `https://${HOMOLOG}.supabase.co` }).ok).toBe(false);
    expect(evaluateTarget({ HOMOLOG_SUPABASE_REF: PROD, NEXT_PUBLIC_SUPABASE_URL: `https://${PROD}.supabase.co` }).ok).toBe(false);
  });

  it("recusa quando não há nenhuma URL para conferir", () => {
    expect(evaluateTarget({ HOMOLOG_SUPABASE_REF: HOMOLOG }).ok).toBe(false);
  });
});

describe("evaluateTarget no modo local", () => {
  const local = {
    HOMOLOG_TARGET: "local",
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
    DATABASE_URL: "postgresql://postgres:segredo@127.0.0.1:54322/postgres",
  };

  it("aceita só hosts da própria máquina e não vaza a senha", () => {
    const r = evaluateTarget(local);
    expect(r).toMatchObject({ ok: true, mode: "local" });
    expect(r.lines.join("\n")).not.toContain("segredo");
    expect(evaluateTarget({ HOMOLOG_TARGET: "local", DATABASE_URL: "postgres://postgres@localhost:5432/postgres" }).ok).toBe(true);
  });

  it("recusa produção, qualquer host remoto, mistura com ref hospedado e modo desconhecido", () => {
    expect(evaluateTarget({ ...local, DATABASE_URL: `postgresql://postgres:x@db.${PROD}.supabase.co:5432/postgres` }).ok).toBe(false);
    expect(evaluateTarget({ ...local, NEXT_PUBLIC_SUPABASE_URL: `https://${HOMOLOG}.supabase.co` }).ok).toBe(false);
    expect(evaluateTarget({ ...local, POSTGRES_URL: "postgres://postgres:x@10.0.0.5:5432/postgres" }).ok).toBe(false);
    expect(evaluateTarget({ ...local, POSTGRES_URL: "postgres://postgres:x@127.0.0.1.nip.io:5432/postgres" }).ok).toBe(false);
    expect(evaluateTarget({ ...local, HOMOLOG_SUPABASE_REF: HOMOLOG }).ok).toBe(false);
    expect(evaluateTarget({ HOMOLOG_TARGET: "local" }).ok).toBe(false);
    expect(evaluateTarget({ ...local, HOMOLOG_TARGET: "prod" }).ok).toBe(false);
  });
});
