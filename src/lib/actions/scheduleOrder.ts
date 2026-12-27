"use server";

import type { CreateOrderItemPayload, PaymentMethod } from "@/lib/checkout";
import { CHECKOUT_LIMIT_OPTIONS, ORDER_LIMITS, buildOrderLimits, enforceLimits } from "@/lib/checkoutGuard";
import { isValidOrderShape } from "@/lib/checkoutInput";
import { humanTokenError } from "@/lib/humanCheck";
import { createWithExpectedTotal, type ConfirmedOrderResult } from "@/lib/checkoutSubmit";
import { checkIpRateLimit, getClientIp, limitDeniedMessage } from "@/lib/rateLimit";
import { requireInput } from "@/lib/actionInput";

export type SubmitScheduledOrderInput = {
  slug: string;
  scheduledFor: string;
  customerName: string;
  customerPhone: string;
  paymentMethod: PaymentMethod;
  observation: string;
  items: CreateOrderItemPayload[];
  idempotencyKey: string;
  captchaToken: string | null;
  /** Total que a tela está mostrando; se o banco chegar a outro, nada é criado. */
  expectedTotal?: number | null;
};

export type SubmitScheduledOrderResult = ConfirmedOrderResult;

const INVALID = "Não foi possível agendar. Revise os dados e tente novamente.";

/** Retirada agendada (sem login). Mesmos freios do checkout; janela e capacidade são decididas no banco. */
export async function submitScheduledOrderAction(input: SubmitScheduledOrderInput): Promise<SubmitScheduledOrderResult> {
  requireInput([input, "object"]);
  if (!isValidOrderShape(input) || typeof input.scheduledFor !== "string" || input.scheduledFor.length > 40 || Number.isNaN(Date.parse(input.scheduledFor))) {
    return { status: "error", message: INVALID };
  }

  const limit = await checkIpRateLimit("pedido:ip", ORDER_LIMITS.ip, CHECKOUT_LIMIT_OPTIONS);
  if (!limit.allowed) return { status: "error", message: limitDeniedMessage(limit) };

  const human = await humanTokenError(input.captchaToken, "pedido", { requiredWhereMandatory: true });
  if (human) return { status: "error", message: human };

  const storeLimits = await enforceLimits(
    buildOrderLimits({ slug: input.slug, ip: await getClientIp(), phone: input.customerPhone }),
    CHECKOUT_LIMIT_OPTIONS,
  );
  if (!storeLimits.allowed) return { status: "error", message: limitDeniedMessage(storeLimits) };

  return createWithExpectedTotal({
    expectedTotal: input.expectedTotal,
    create: {
      name: "create_scheduled_order",
      args: {
        p_slug: input.slug,
        p_scheduled_for: input.scheduledFor,
        p_customer_name: input.customerName,
        p_customer_phone: input.customerPhone,
        p_payment_method: input.paymentMethod,
        p_items: input.items,
        p_idempotency_key: input.idempotencyKey,
        p_observation: input.observation || null,
      },
    },
    check: { p_fulfillment_type: "pickup" },
    invalidMessage: INVALID,
  });
}
