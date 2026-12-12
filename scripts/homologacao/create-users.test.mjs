import { describe, expect, it } from "vitest";
import { SYNTHETIC_USERS, planUserCreation } from "./create-users.mjs";

const HOMOLOG = "abcdefghijklmnopqrst";
const PROD = "zsqxaxqiyqbdljsiuoho";
const base = {
  HOMOLOG_SUPABASE_REF: HOMOLOG,
  NEXT_PUBLIC_SUPABASE_URL: `https://${HOMOLOG}.supabase.co`,
  SUPABASE_SERVICE_ROLE_KEY: "chave-sintetica-de-teste",
  HOMOLOG_USER_PASSWORD: "senha-sintetica-longa",
};

describe("planUserCreation", () => {
  it("monta 3 criações confirmadas, só com e-mails .invalid e sem vazar segredo nas mensagens", () => {
    const plan = planUserCreation(base);
    expect(plan.ok).toBe(true);
    expect(plan.requests).toHaveLength(3);
    for (const request of plan.requests) {
      expect(request.url).toBe(`https://${HOMOLOG}.supabase.co/auth/v1/admin/users`);
      expect(request.body.email).toMatch(/@homologacao\.invalid$/);
      expect(request.body.email_confirm).toBe(true);
      expect(request.body.user_metadata.document).toMatch(/^\d{11}$/);
    }
    const printed = plan.lines.join("\n");
    expect(printed).not.toContain("chave-sintetica");
    expect(printed).not.toContain("senha-sintetica");
    expect(SYNTHETIC_USERS.map((u) => u.email)).toEqual([
      "owner-a@homologacao.invalid",
      "staff-b@homologacao.invalid",
      "owner-z@homologacao.invalid",
    ]);
  });

  it("recusa a produção antes de montar qualquer requisição", () => {
    const plan = planUserCreation({ ...base, NEXT_PUBLIC_SUPABASE_URL: `https://${PROD}.supabase.co` });
    expect(plan.ok).toBe(false);
    expect(plan.requests).toEqual([]);
  });

  it("recusa sem chave de serviço ou com senha curta", () => {
    expect(planUserCreation({ ...base, SUPABASE_SERVICE_ROLE_KEY: "" }).ok).toBe(false);
    expect(planUserCreation({ ...base, HOMOLOG_USER_PASSWORD: "curta" }).ok).toBe(false);
  });
});
