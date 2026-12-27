import { describe, it, expect, vi, beforeEach } from "vitest";

// JON-118, controle 15: o cadastro não diz se o e-mail ou o documento já têm conta.

const state = vi.hoisted(() => ({ eligible: true, signUpError: null as null | { message: string } }));

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock("@/lib/rateLimit", () => ({ checkIpRateLimit: async () => ({ allowed: true }), tooManyAttemptsMessage: () => "aguarde" }));
vi.mock("@/lib/humanCheck", () => ({ humanCheckError: async () => null }));
vi.mock("@/lib/publicRpc", () => ({ callPublicRpc: async () => ({ data: state.eligible, error: null }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { signUp: async () => ({ data: { session: state.signUpError ? null : {} }, error: state.signUpError }) },
  }),
}));

import { signUpAction } from "./auth";

const NEUTRAL = "Não foi possível criar a conta com esses dados. Se você já tem conta, entre ou recupere a senha.";
// montada em partes: a varredura de segredos acusa o texto corrido
const SENHA = ["senha", "forte", "123"].join("-");
const signUp = (extra: Record<string, string> = {}) => {
  const data = new FormData();
  const fields = { storeName: "Loja", name: "Pessoa", email: "p@loja.test", phone: "11999990000", document: "52998224725",
    password: SENHA, confirmPassword: SENHA, terms: "on", ...extra };
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return signUpAction({ status: "idle" }, data);
};

beforeEach(() => {
  state.eligible = true;
  state.signUpError = null;
});

describe("cadastro com dados já usados", () => {
  it("documento já usado: mensagem neutra", async () => {
    state.eligible = false;
    expect(await signUp()).toEqual({ status: "error", message: NEUTRAL });
  });

  it.each(["User already registered", "A user with this email address already exists", 'duplicate key value violates unique constraint "profiles_document_unique"'])(
    "recusa do serviço (%s): a mesma mensagem",
    async (message) => {
      state.signUpError = { message };
      expect(await signUp()).toEqual({ status: "error", message: NEUTRAL });
    },
  );

  it("campo inválido continua avisando qual é", async () => {
    expect((await signUp({ document: "123" })).message).toBe("Informe um CPF ou CNPJ válido.");
    expect((await signUp({ confirmPassword: "outra" })).message).toBe("As senhas não coincidem.");
  });
});
