import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ captureMessage: vi.fn() }));
vi.mock("@sentry/nextjs", () => ({ captureMessage: h.captureMessage }));

let alert: typeof import("./billingAlert");
beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  h.captureMessage.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  alert = await import("./billingAlert");
});

describe("alertas de cobrança", () => {
  it("avisa 401, 413, 5xx, pagamento não verificado e evento sem assinatura correspondente", () => {
    for (const [status, body] of [
      [401, { error: "not_authorized" }],
      [413, { error: "too_large" }],
      [500, { error: "processing_failed" }],
      [503, { error: "verification_unavailable" }],
      [200, { ok: true, result: "unverified", reason: "cannot_verify" }],
      [200, { ok: true, result: "value_mismatch" }],
    ] as const) alert.reportWebhookOutcome("webhook-asaas", { status, body });
    expect(h.captureMessage.mock.calls.map(([, o]) => [o.tags.codigo, o.level])).toEqual([
      ["not_authorized", "warning"],
      ["too_large", "warning"],
      ["processing_failed", "error"],
      ["verification_unavailable", "error"],
      ["cannot_verify", "error"],
      ["value_mismatch", "warning"],
    ]);
  });

  it("fica em silêncio no que é normal: aplicado, repetido, atrasado, ignorado", () => {
    for (const result of ["applied", "duplicate", "stale", "noop", "cancelled", undefined]) {
      alert.reportWebhookOutcome("webhook-asaas", { status: 200, body: { ok: true, result } });
    }
    expect(h.captureMessage).not.toHaveBeenCalled();
  });

  it("um robô repetindo a mesma falha gera um alerta só", () => {
    for (let i = 0; i < 50; i++) alert.reportWebhookOutcome("webhook-asaas", { status: 401, body: { error: "not_authorized" } });
    expect(h.captureMessage).toHaveBeenCalledTimes(1);
  });

  it("texto que não seja um código fixo nunca sai", () => {
    alert.reportBillingFailure("conciliacao", "erro do cliente fulano@exemplo.invalid", "error");
    expect(JSON.stringify(h.captureMessage.mock.calls)).not.toContain("fulano");
  });

  it("Sentry quebrado não derruba o webhook", () => {
    h.captureMessage.mockImplementation(() => {
      throw new Error("fora do ar");
    });
    expect(() => alert.reportBillingFailure("conciliacao", "errors", "error")).not.toThrow();
  });
});
