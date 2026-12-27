import { describe, it, expect, vi, beforeEach } from "vitest";

const state = vi.hoisted(() => ({
  calls: [] as string[],
  documentError: null as null | { message: string },
  sent: null as null | Record<string, unknown>,
  profile: null as null | { document: string | null; is_master: boolean },
  memberships: [] as { restaurant_id: string }[],
  readError: null as null | { message: string },
}));

vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/rateLimit", () => ({ checkIpRateLimit: async () => ({ allowed: true }), tooManyAttemptsMessage: () => "aguarde" }));
vi.mock("@/lib/publicRpc", () => ({
  callPublicRpc: async (name: string, args: Record<string, unknown>) => {
    state.calls.push(name);
    state.sent = args;
    return { data: null, error: state.documentError };
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    from: (table: string) => {
      const reply = () => ({
        data: state.readError ? null : table === "profiles" ? state.profile : state.memberships,
        error: state.readError,
      });
      const query = { select: () => query, eq: () => query, limit: async () => reply(), maybeSingle: async () => reply() };
      return query;
    },
    rpc: async (name: string) => {
      if (name === "get_my_access_state") return { data: null, error: null }; // loja liberada (ver blockedStore.test.ts)
      state.calls.push(name);
      return { data: null, error: { code: "23505", message: "slug_taken" } }; // encerra antes do restante do passo
    },
  }),
}));

import { savePasso1Action } from "./onboarding";

const send = (document?: string) => {
  const data = new FormData();
  data.set("name", "Loja Nova");
  data.set("slug", "loja-nova");
  if (document !== undefined) data.set("document", document);
  return savePasso1Action({ status: "idle" }, data);
};

beforeEach(() => {
  state.calls = [];
  state.documentError = null;
  state.sent = null;
  state.profile = { document: "52998224725", is_master: false };
  state.memberships = [];
  state.readError = null;
});

describe("passo 1: conta sem CPF/CNPJ (entrou por convite)", () => {
  it("grava o documento da própria conta antes de criar a loja", async () => {
    await send("529.982.247-25");
    expect(state.calls).toEqual(["set_document_for_user", "create_restaurant"]);
    expect(state.sent).toEqual({ p_user_id: "u1", p_document: "52998224725" });
  });

  it("documento já usado: não cria a loja", async () => {
    state.documentError = { message: "document_in_use" };
    expect((await send("52998224725")).message).toMatch(/já utilizou o período de teste/);
    expect(state.calls).toEqual(["set_document_for_user"]);
  });

  it.each(["document_already_set", "Could not find the function public.set_document_for_user"])("%s: segue para a loja", async (message) => {
    state.documentError = { message };
    await send("52998224725");
    expect(state.calls).toEqual(["set_document_for_user", "create_restaurant"]);
  });

  it("documento inválido: nada é chamado; conta que já tem documento segue como antes", async () => {
    expect((await send("111.111.111-11")).message).toMatch(/CPF ou CNPJ/);
    expect(state.calls).toEqual([]);
    await send();
    expect(state.calls).toEqual(["create_restaurant"]);
  });
});

// A tela pode não ter mostrado o campo (consulta que falhou, página aberta antes da troca de versão): o servidor decide.
describe("passo 1: envio sem o campo de documento", () => {
  it("conta sem documento e sem loja: pede o CPF/CNPJ e não cria a loja", async () => {
    state.profile = { document: null, is_master: false };
    expect(await send()).toMatchObject({ status: "error", askDocument: true, message: expect.stringMatching(/CPF ou CNPJ/) });
    expect(state.calls).toEqual([]);
  });

  it("consulta que falha: pede para tentar de novo e não cria a loja", async () => {
    state.readError = { message: "fetch failed" };
    const result = await send();
    expect(result.message).toMatch(/Tente novamente/);
    expect(state.calls).toEqual([]);
  });

  it.each([
    ["dono comum, com documento", { document: "52998224725", is_master: false }, []],
    ["quem já tem loja", { document: null, is_master: false }, [{ restaurant_id: "r1" }]],
    ["master sem documento", { document: null, is_master: true }, []],
  ])("%s: segue como antes", async (_name, profile, memberships) => {
    state.profile = profile;
    state.memberships = memberships;
    await send();
    expect(state.calls).toEqual(["create_restaurant"]);
  });
});
