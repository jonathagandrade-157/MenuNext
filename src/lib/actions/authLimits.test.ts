import { beforeEach, describe, expect, it, vi } from "vitest";

// JON-120: com o contador de tentativas fora do ar, nenhuma ação sensível pode ser liberada em silêncio.
const h = vi.hoisted(() => ({
  hit: vi.fn(),
  signUp: vi.fn(),
  signIn: vi.fn(),
  reset: vi.fn(),
  restaurant: vi.fn(),
  geocode: vi.fn(),
  ip: "203.0.113.7",
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": h.ip }),
  cookies: async () => ({ get: () => undefined, delete: () => {} }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock("@/lib/supabase/admin", () => ({ isAdminConfigured: () => true, createAdminClient: () => ({ rpc: h.hit }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { signUp: h.signUp, signInWithPassword: h.signIn, resetPasswordForEmail: h.reset } }),
}));
vi.mock("@/lib/humanCheck", () => ({ humanCheckError: async () => null }));
vi.mock("@/lib/publicRpc", () => ({ callPublicRpc: async () => ({ data: true, error: null }) }));
vi.mock("@/lib/site-url", () => ({ getRequestOrigin: async () => "https://exemplo.com.br" }));
vi.mock("@/lib/tenant", () => ({ resolvePostAuthPath: async () => "/painel" }));
vi.mock("@/lib/store", () => ({ getPublicRestaurantBySlug: h.restaurant }));
vi.mock("@/lib/geocoding", () => ({ geocodeAddress: h.geocode }));

import { signInAction, signUpAction } from "./auth";
import { getDeliveryQuoteAction } from "./delivery-quote";
import { requestPasswordResetAction } from "./passwordReset";

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
const SIGNUP = {
  storeName: "Loja Teste", name: "Pessoa Teste", email: "pessoa@exemplo.com.br", phone: "11900000000",
  document: "52998224725", password: "Farofa-9317-azul", confirmPassword: "Farofa-9317-azul", terms: "on",
};
const idle = { status: "idle" } as never;
const counterUp = () => h.hit.mockResolvedValue({ data: [{ is_allowed: true, retry_after: 0 }], error: null });
const counterDown = () => h.hit.mockResolvedValue({ data: null, error: { message: "fora do ar" } });
const outcome = (run: Promise<unknown>) => run.catch((e: Error) => e.message);

let ipCount = 0;
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  h.ip = `203.0.113.${++ipCount}`;
  h.signUp.mockResolvedValue({ data: { session: {} }, error: null });
  h.signIn.mockResolvedValue({ error: { message: "Invalid login credentials" } });
  h.reset.mockResolvedValue({ error: null });
  h.restaurant.mockResolvedValue({ service_delivery: true, delivery_fee_method: "per_km", delivery_fee: 2, delivery_radius_km: 5, latitude: -23.5, longitude: -46.6 });
  h.geocode.mockResolvedValue({ ok: true, point: { lat: -23.5, lng: -46.6 } });
});

describe("cadastro", () => {
  it("contador no ar: cria a conta", async () => {
    counterUp();
    expect(await outcome(signUpAction(idle, form(SIGNUP)))).toContain("REDIRECT /onboarding");
    expect(h.signUp).toHaveBeenCalledTimes(1);
  });

  it("contador fora do ar: não cria conta e avisa que nada foi registrado", async () => {
    counterDown();
    expect(await outcome(signUpAction(idle, form(SIGNUP)))).toMatchObject({ status: "error", message: expect.stringContaining("Nada foi registrado") });
    expect(h.signUp).not.toHaveBeenCalled();
  });
});

describe("recuperação de senha", () => {
  it("contador fora do ar: não dispara e-mail", async () => {
    counterDown();
    const result = await requestPasswordResetAction(idle, form({ email: "pessoa@exemplo.com.br" }));
    expect(result).toMatchObject({ status: "error", message: expect.stringContaining("Nada foi registrado") });
    expect(h.reset).not.toHaveBeenCalled();
  });

  it("só o limite por e-mail fora do ar também recusa", async () => {
    h.hit.mockResolvedValueOnce({ data: [{ is_allowed: true, retry_after: 0 }], error: null }).mockRejectedValueOnce(new Error("rede"));
    expect(await requestPasswordResetAction(idle, form({ email: "pessoa@exemplo.com.br" }))).toMatchObject({ status: "error" });
    expect(h.reset).not.toHaveBeenCalled();
  });
});

describe("frete por distância", () => {
  it("contador fora do ar: não faz a consulta paga", async () => {
    counterDown();
    const address = { street: "Rua Exemplo", number: "1", neighborhood: "Centro", city: "São Paulo", state: "SP", zip: "01000000" };
    expect(await getDeliveryQuoteAction("loja-teste", address)).toMatchObject({ status: "error" });
    expect(h.geocode).not.toHaveBeenCalled();
  });
});

describe("login com o contador fora do ar", () => {
  it("o lojista continua entrando", async () => {
    counterDown();
    h.signIn.mockResolvedValue({ error: null });
    expect(await outcome(signInAction(idle, form({ email: "dono@exemplo.com.br", password: "certa" })))).toBe("REDIRECT /painel");
  });

  it("a adivinhação para no limite por IP", async () => {
    counterDown();
    for (let i = 0; i < 25; i++) await signInAction(idle, form({ email: `alvo${i}@exemplo.com.br`, password: "x" }));
    expect(h.signIn).toHaveBeenCalledTimes(10);
  });

  it("a adivinhação de uma conta para mesmo trocando de IP", async () => {
    counterDown();
    for (let i = 0; i < 25; i++) {
      h.ip = `198.51.100.${i + 1}`;
      await signInAction(idle, form({ email: "vitima@exemplo.com.br", password: "x" }));
    }
    expect(h.signIn).toHaveBeenCalledTimes(10);
  });
});
