import { describe, expect, it, vi } from "vitest";
import { handlePaymentNotification, onlinePaymentLabel, type ApplyEvent } from "./onlinePayment";
import { createSimulatedProvider } from "./onlinePaymentSimulator";

const STORE = "11111111-1111-4111-8111-111111111111";

async function setup() {
  const sim = createSimulatedProvider("segredo-de-teste");
  const { ref, url } = await sim.provider.createCheckout({ restaurantId: STORE, amount: 30 });
  const apply = vi.fn<ApplyEvent>(async () => "applied");
  return { ...sim, ref, url, apply };
}

describe("aviso de pagamento (provedor simulado)", () => {
  it("grava o estado que o PROVEDOR informa, com loja e valor dele", async () => {
    const { provider, emit, ref, url, apply } = await setup();
    const n = emit(ref, "paid", "ev-a");
    expect(await handlePaymentNotification(provider, apply, n.body, n.signature)).toEqual({ status: 200, outcome: "applied" });
    expect(apply).toHaveBeenCalledWith({ provider: "simulado", eventId: "ev-a", ref, restaurantId: STORE, amount: 30, status: "paid" });
    expect(url.startsWith("https://pagamento.invalid/")).toBe(true);
  });

  it("aviso forjado não consulta nem grava", async () => {
    const { provider, emit, ref, apply } = await setup();
    const n = emit(ref, "paid");
    for (const signature of [null, "", "0".repeat(64), n.signature.slice(1)]) {
      expect((await handlePaymentNotification(provider, apply, n.body, signature)).status).toBe(401);
    }
    expect((await handlePaymentNotification(provider, apply, n.body.replace(ref, "sim-999"), n.signature)).status).toBe(401);
    expect(apply).not.toHaveBeenCalled();
  });

  it("o corpo não decide o estado: aviso antigo relido mostra o estado atual", async () => {
    const { provider, emit, ref, apply } = await setup();
    const paid = emit(ref, "paid");
    emit(ref, "refunded");
    await handlePaymentNotification(provider, apply, paid.body, paid.signature);
    expect(apply.mock.calls[0][0].status).toBe("refunded");
  });

  it("pede reenvio quando não conseguiu gravar", async () => {
    const { provider, emit, ref } = await setup();
    const n = emit(ref, "paid");
    expect((await handlePaymentNotification(provider, async () => "unknown", n.body, n.signature)).status).toBe(500);
    expect((await handlePaymentNotification(provider, async () => Promise.reject(new Error("banco fora")), n.body, n.signature)).status).toBe(500);
  });

  it("rótulo só para estado conhecido", () => {
    expect(onlinePaymentLabel("refunded")).toBe("Cartão online: estornado");
    expect(onlinePaymentLabel(null)).toBeNull();
    expect(onlinePaymentLabel("aprovado")).toBeNull();
  });
});
