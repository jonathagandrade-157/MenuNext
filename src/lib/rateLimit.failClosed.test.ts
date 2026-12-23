import { beforeEach, describe, expect, it, vi } from "vitest";

// F05: o contador de tentativas falha ABERTO por padrão (leituras públicas) e FECHADO quando o chamador pede
// (pedido, cupom, cadastro, nova senha, frete); o login usa um contador local. Aqui o cliente de servidor é simulado; o contador real é testado em rate_limits.sql.
const h = vi.hoisted(() => ({ configured: true, rpc: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/supabase/admin", () => ({
  isAdminConfigured: () => h.configured,
  createAdminClient: () => ({ rpc: h.rpc }),
}));

import { checkRateLimit, limitDeniedMessage, tooManyAttemptsMessage } from "./rateLimit";

const rule = { limit: 5, windowSeconds: 60 };

beforeEach(() => {
  h.configured = true;
  h.rpc.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("checkRateLimit", () => {
  it("contador respondeu: vale a resposta dele, com ou sem failClosed", async () => {
    h.rpc.mockResolvedValue({ data: [{ is_allowed: false, retry_after: 42 }], error: null });
    expect(await checkRateLimit("s", "id", rule)).toEqual({ allowed: false, retryAfterSeconds: 42 });
    expect(await checkRateLimit("s", "id", rule, { failClosed: true })).toEqual({ allowed: false, retryAfterSeconds: 42 });
    h.rpc.mockResolvedValue({ data: [{ is_allowed: true, retry_after: 0 }], error: null });
    expect(await checkRateLimit("s", "id", rule, { failClosed: true })).toEqual({ allowed: true, retryAfterSeconds: 0 });
  });

  const outages: [string, () => void][] = [
    ["erro do banco", () => h.rpc.mockResolvedValue({ data: null, error: { message: "boom" } })],
    ["exceção de rede", () => h.rpc.mockRejectedValue(new Error("fetch failed"))],
    ["resposta vazia", () => h.rpc.mockResolvedValue({ data: [], error: null })],
    ["resposta sem is_allowed", () => h.rpc.mockResolvedValue({ data: [{}], error: null })],
    ["sem credencial de servidor", () => (h.configured = false)],
  ];

  for (const [name, arrange] of outages) {
    it(`${name}: padrão libera; failClosed recusa como indisponível`, async () => {
      arrange();
      expect(await checkRateLimit("s", "id", rule)).toEqual({ allowed: true, retryAfterSeconds: 0 });
      expect(await checkRateLimit("s", "id", rule, { failClosed: true })).toEqual({
        allowed: false,
        retryAfterSeconds: 0,
        unavailable: true,
      });
    });

    it(`${name}: localFallback conta na instância e recusa ao estourar`, async () => {
      arrange();
      const hit = () => checkRateLimit("local", name, rule, { localFallback: true });
      for (let i = 0; i < rule.limit; i++) expect(await hit()).toEqual({ allowed: true, retryAfterSeconds: 0 });
      expect(await hit()).toMatchObject({ allowed: false });
    });
  }
});

describe("limitDeniedMessage", () => {
  it("indisponível não manda esperar minutos; estouro manda", () => {
    expect(limitDeniedMessage({ retryAfterSeconds: 0, unavailable: true })).toContain("Nada foi registrado");
    expect(limitDeniedMessage({ retryAfterSeconds: 120 })).toBe(tooManyAttemptsMessage(120));
  });
});
