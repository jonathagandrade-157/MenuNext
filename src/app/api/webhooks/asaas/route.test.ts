import { beforeEach, describe, expect, it, vi } from "vitest";

// JON-118, controle 11: as funções do webhook de cobrança só são chamadas com a chave de servidor, e a rota tem
// um limite por IP folgado o bastante para os reenvios do provedor.

const h = vi.hoisted(() => ({
  admin: [] as string[],
  visitor: [] as string[],
  configured: true,
  allowed: true,
  limits: [] as { scope: string; limit: number; windowSeconds: number }[],
}));

vi.mock("@/lib/supabase/admin", () => ({
  isAdminConfigured: () => h.configured,
  createAdminClient: () => ({
    rpc: async (fn: string) => {
      h.admin.push(fn);
      return { data: fn === "billing_webhook_token_valid" ? true : "ignored", error: null };
    },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (fn: string) => {
      h.visitor.push(fn);
      return { data: true, error: null };
    },
  }),
}));
vi.mock("@/lib/rateLimit", () => ({
  checkIpRateLimit: async (scope: string, rule: { limit: number; windowSeconds: number }) => {
    h.limits.push({ scope, ...rule });
    return { allowed: h.allowed, retryAfterSeconds: h.allowed ? 0 : 42 };
  },
}));

import { POST } from "./route";

const send = () =>
  POST(
    new Request("http://localhost/api/webhooks/asaas", {
      method: "POST",
      headers: { "asaas-access-token": "token-de-teste" },
      body: JSON.stringify({ id: "evt_1", event: "PAYMENT_OVERDUE", payment: { id: "pay_1", subscription: "sub_1" } }),
    }),
  );

beforeEach(() => {
  h.admin.length = 0;
  h.visitor.length = 0;
  h.limits.length = 0;
  h.configured = true;
  h.allowed = true;
});

describe("rota do webhook de cobrança", () => {
  it("confere o token e aplica o evento só com a chave de servidor", async () => {
    const response = await send();
    expect(response.status).toBe(200);
    expect(h.admin).toEqual(["billing_webhook_token_valid", "process_asaas_webhook"]);
    expect(h.visitor).toEqual([]);
  });

  it("sem a chave de servidor responde 503 para o provedor reenviar, sem chamar o banco", async () => {
    h.configured = false;
    const response = await send();
    expect(response.status).toBe(503);
    expect([...h.admin, ...h.visitor]).toEqual([]);
  });

  it("acima do limite por IP responde 429 com a espera, sem chamar o banco", async () => {
    h.allowed = false;
    const response = await send();
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("42");
    expect([...h.admin, ...h.visitor]).toEqual([]);
  });

  it("o limite é de pelo menos um evento por segundo do mesmo IP, para não barrar reenvio", async () => {
    await send();
    expect(h.limits).toHaveLength(1);
    expect(h.limits[0].limit / h.limits[0].windowSeconds).toBeGreaterThanOrEqual(1);
    expect(h.limits[0].limit).toBeGreaterThanOrEqual(600);
  });
});
