/** Provedor SIMULADO para testes (JON-214). Não fala com serviço nenhum e não deve ser ligado a rota do app. */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { OnlinePaymentStatus, PaymentProvider, ProviderPayment } from "./onlinePayment";

export function createSimulatedProvider(secret: string) {
  const payments = new Map<string, ProviderPayment>();
  let sequence = 0;
  const sign = (body: string) => createHmac("sha256", secret).update(body, "utf8").digest("hex");

  const provider: PaymentProvider = {
    name: "simulado",
    async createCheckout({ restaurantId, amount }) {
      const ref = `sim-${++sequence}`;
      payments.set(ref, { ref, restaurantId, amount, status: "pending" });
      return { ref, url: `https://pagamento.invalid/${ref}` };
    },
    readNotification(rawBody, signature) {
      if (!secret || !signature) return null;
      const expected = Buffer.from(sign(rawBody));
      const given = Buffer.from(signature);
      if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
      try {
        const body = JSON.parse(rawBody) as { eventId?: unknown; ref?: unknown };
        return typeof body.eventId === "string" && typeof body.ref === "string" ? { eventId: body.eventId, ref: body.ref } : null;
      } catch {
        return null;
      }
    },
    async getPayment(ref) {
      const payment = payments.get(ref);
      return payment ? { ...payment } : null;
    },
  };

  /** Muda o estado "no provedor" e devolve o aviso assinado, como ele mandaria. */
  function emit(ref: string, status: OnlinePaymentStatus, eventId = `ev-${++sequence}`) {
    const payment = payments.get(ref);
    if (payment) payment.status = status;
    const body = JSON.stringify({ eventId, ref });
    return { body, signature: sign(body) };
  }

  return { provider, emit };
}
