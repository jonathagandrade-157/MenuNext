"use server";

import type { CreateOrderItemPayload, PaymentMethod } from "@/lib/checkout";
import { CHECKOUT_LIMIT_OPTIONS, ORDER_LIMITS, buildOrderLimits, enforceLimits } from "@/lib/checkoutGuard";
import { isValidOrderShape } from "@/lib/checkoutInput";
import { humanTokenError } from "@/lib/humanCheck";
import { friendlyOrderError } from "@/lib/orderErrors";
import { callPublicRpc } from "@/lib/publicRpc";
import { checkIpRateLimit, getClientIp, limitDeniedMessage } from "@/lib/rateLimit";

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
};

export type SubmitScheduledOrderResult = { status: "success"; publicId: string } | { status: "error"; message: string };

const INVALID = "Não foi possível agendar. Revise os dados e tente novamente.";

/** Retirada agendada (sem login). Mesmos freios do checkout; janela e capacidade são decididas no banco. */
export async function submitScheduledOrderAction(input: SubmitScheduledOrderInput): Promise<SubmitScheduledOrderResult> {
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

  const { data, error } = await callPublicRpc<{ public_id: string }[]>("create_scheduled_order", {
    p_slug: input.slug,
    p_scheduled_for: input.scheduledFor,
    p_customer_name: input.customerName,
    p_customer_phone: input.customerPhone,
    p_payment_method: input.paymentMethod,
    p_items: input.items,
    p_idempotency_key: input.idempotencyKey,
    p_observation: input.observation || null,
  });
  if (error) return { status: "error", message: friendlyOrderError(error.message) };
  const publicId = data?.[0]?.public_id;
  return publicId ? { status: "success", publicId } : { status: "error", message: INVALID };
}
