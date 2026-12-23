import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ rpc: vi.fn(), captureMessage: vi.fn() }));
vi.mock("@sentry/nextjs", () => ({ captureMessage: h.captureMessage }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: h.rpc }) }));
vi.mock("@/lib/asaas", () => ({ getAsaasPayment: vi.fn(), isAsaasConfigured: () => true }));

const GOOD = "t".repeat(40);
let POST: typeof import("./route").POST;
const call = (token: string, ip: string | null, body = '{"id":"evt_1","event":"PAYMENT_VIEWED"}') =>
  POST(new Request("https://menunext.test/api/webhooks/asaas", {
    method: "POST",
    headers: { "asaas-access-token": token, ...(ip ? { "x-forwarded-for": ip } : {}) },
    body,
  }));

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  h.rpc.mockImplementation(async (_fn: string, args: { p_webhook_token: string }) => ({ data: args.p_webhook_token === GOOD, error: null }));
  ({ POST } = await import("./route"));
});

describe("POST /api/webhooks/asaas", () => {
  it("aviso verdadeiro passa, quantas vezes vier", async () => {
    for (let i = 0; i < 60; i++) expect((await call(GOOD, "203.0.113.5")).status).toBe(200);
  });

  it("20 tokens errados do mesmo IP: depois responde 429 sem consultar o banco; outro IP segue normal", async () => {
    for (let i = 0; i < 20; i++) expect((await call("errado", "203.0.113.9")).status).toBe(401);
    h.rpc.mockClear();
    const res = await call("errado", "203.0.113.9");
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(h.rpc).not.toHaveBeenCalled();
    expect((await call(GOOD, "203.0.113.5")).status).toBe(200);
  });

  it("sem IP identificado nunca bloqueia o aviso verdadeiro", async () => {
    for (let i = 0; i < 30; i++) await call("errado", null);
    expect((await call(GOOD, null)).status).toBe(200);
  });

  it("corpo acima do limite: 413; ilegível: 400", async () => {
    expect((await call(GOOD, "203.0.113.5", `"${"x".repeat(256 * 1024)}"`)).status).toBe(413);
    expect((await call(GOOD, "203.0.113.5", "{")).status).toBe(400);
  });

  it("o alerta não leva token, IP nem corpo", async () => {
    await call("token-secreto-errado", "203.0.113.9", '{"nome":"fulano"}');
    expect(h.captureMessage).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(h.captureMessage.mock.calls)).not.toMatch(/token-secreto|203\.0|fulano/);
  });
});
