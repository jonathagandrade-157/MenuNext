import { createHash } from "node:crypto";
import { describe, it, expect, vi, beforeEach } from "vitest";

const state = vi.hoisted(() => ({
  invite: null as null | { email: string; status: string },
  signUpError: null as null | { message: string },
  lookupError: null as null | { message: string },
  signUps: [] as { email: string; data: Record<string, unknown> }[],
}));

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock("@/lib/rateLimit", () => ({
  checkIpRateLimit: async () => ({ allowed: true }),
  checkRateLimit: async () => ({ allowed: true }),
  hashIdentifier: (v: string) => v,
  tooManyAttemptsMessage: () => "aguarde",
}));
vi.mock("@/lib/humanCheck", () => ({ humanCheckError: async () => null }));
vi.mock("@/lib/publicRpc", () => ({ callPublicRpc: async () => ({ data: true, error: null }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (name: string) => ({
      data: name === "get_restaurant_invite_by_token" && state.invite && !state.lookupError ? [state.invite] : null,
      error: state.lookupError,
    }),
    auth: {
      signUp: async (input: { email: string; options: { data: Record<string, unknown> } }) => {
        state.signUps.push({ email: input.email, data: input.options.data });
        return state.signUpError ? { data: { session: null }, error: state.signUpError } : { data: { session: {} }, error: null };
      },
    },
  }),
}));

import { signUpAction } from "./auth";

const TOKEN = "3b241101-e2bb-4255-8caf-4136c566a962";
const form = (extra: Record<string, string> = {}) => {
  const data = new FormData();
  const fields = { name: "Pessoa Teste", email: "Equipe@Loja.test", phone: "11999990000", password: "senha-forte-123", confirmPassword: "senha-forte-123", terms: "on", ...extra };
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};
const signUp = (extra?: Record<string, string>) => signUpAction({ status: "idle" }, form(extra));
const invited = { next: `/convite/${TOKEN}` };

beforeEach(() => {
  state.invite = { email: "equipe@loja.test", status: "pending" };
  state.signUpError = null;
  state.signUps = [];
  state.lookupError = null;
});

describe("cadastro por convite (JON-31)", () => {
  it("não pede nome de loja nem CPF/CNPJ, manda só o hash do convite e volta para ele", async () => {
    await expect(signUp(invited)).rejects.toThrow(`REDIRECT /convite/${TOKEN}`);
    expect(state.signUps).toHaveLength(1);
    // o código em claro nunca vai para os metadados da conta
    expect(state.signUps[0].data.invite_hash).toBe(createHash("sha256").update(TOKEN).digest("hex"));
    expect(JSON.stringify(state.signUps[0].data)).not.toContain(TOKEN);
    expect(state.signUps[0].data).not.toHaveProperty("document");
    expect(state.signUps[0].data).not.toHaveProperty("store_name");
  });

  it("outro e-mail: avisa antes de criar a conta", async () => {
    state.invite = { email: "outra@loja.test", status: "pending" };
    const result = await signUp(invited);
    expect(result.message).toMatch(/e-mail que recebeu o convite/);
    expect(state.signUps).toHaveLength(0);
  });

  it.each(["expired", "revoked", "accepted", "inexistente"])("convite %s: não cria a conta", async (status) => {
    state.invite = status === "inexistente" ? null : { email: "equipe@loja.test", status };
    const result = await signUp(invited);
    expect(result.message).toMatch(/não vale mais/);
    expect(state.signUps).toHaveLength(0);
  });

  it("falha na consulta do convite: pede para tentar de novo, sem dizer que o convite não vale", async () => {
    state.lookupError = { message: "fetch failed" };
    const result = await signUp(invited);
    expect(result.message).toMatch(/Tente novamente/);
    expect(result.message).not.toMatch(/não vale mais/);
    expect(state.signUps).toHaveLength(0);
  });

  it("banco que ainda exige documento: passa a pedir, e com ele o cadastro segue", async () => {
    state.signUpError = { message: "Database error saving new user" };
    const refused = await signUp(invited);
    expect(refused).toMatchObject({ status: "error", askDocument: true });
    state.signUpError = null;
    await expect(signUp({ ...invited, document: "529.982.247-25" })).rejects.toThrow(`REDIRECT /convite/${TOKEN}`);
    expect(state.signUps.at(-1)?.data.document).toBe("52998224725");
  });

  it("cadastro comum continua exigindo loja e documento", async () => {
    expect((await signUp()).message).toMatch(/nome da sua loja/);
    expect((await signUp({ storeName: "Loja" })).message).toMatch(/CPF ou CNPJ/);
    expect((await signUp({ next: "/convite/abc" })).message).toMatch(/nome da sua loja/);
    expect(state.signUps).toHaveLength(0);
  });
});
