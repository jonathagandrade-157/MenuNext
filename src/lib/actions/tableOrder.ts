"use server";

import type { CreateOrderItemPayload } from "@/lib/checkout";
import { CHECKOUT_LIMIT_OPTIONS, ORDER_LIMITS, buildOrderLimits, enforceLimits } from "@/lib/checkoutGuard";
import { CHECKOUT_LIMITS, isValidItemsShape } from "@/lib/checkoutInput";
import { humanTokenError } from "@/lib/humanCheck";
import { friendlyOrderError } from "@/lib/orderErrors";
import { callPublicRpc } from "@/lib/publicRpc";
import { checkIpRateLimit, getClientIp, limitDeniedMessage } from "@/lib/rateLimit";
import { isTableCode } from "@/lib/tables";

export type SubmitTableOrderInput = {
  slug: string;
  tableCode: string;
  customerName: string;
  observation: string;
  items: CreateOrderItemPayload[];
  idempotencyKey: string;
  captchaToken: string | null;
};

export type SubmitTableOrderResult = { status: "success"; publicId: string; orderNumber: number } | { status: "error"; message: string };

const INVALID = "Não foi possível enviar o pedido. Revise os dados e tente novamente.";

/**
 * Pedido feito na mesa (sem login). Mesmos freios do checkout de entrega (IP, anti-robô, loja) mais um limite por
 * mesa; preço, itens, mesa e conta são conferidos no banco (create_table_order).
 */
export async function submitTableOrderAction(input: SubmitTableOrderInput): Promise<SubmitTableOrderResult> {
  if (
    !input ||
    typeof input.slug !== "string" || input.slug.length === 0 || input.slug.length > CHECKOUT_LIMITS.slug ||
    !isTableCode(input.tableCode) ||
    typeof input.customerName !== "string" || input.customerName.length > CHECKOUT_LIMITS.name ||
    typeof input.observation !== "string" || input.observation.length > CHECKOUT_LIMITS.observation ||
    typeof input.idempotencyKey !== "string" || input.idempotencyKey.length === 0 || input.idempotencyKey.length > CHECKOUT_LIMITS.idempotencyKey ||
    (input.captchaToken !== null && (typeof input.captchaToken !== "string" || input.captchaToken.length > CHECKOUT_LIMITS.captchaToken)) ||
    !isValidItemsShape(input.items)
  ) {
    return { status: "error", message: INVALID };
  }

  const limit = await checkIpRateLimit("pedido:ip", ORDER_LIMITS.ip, CHECKOUT_LIMIT_OPTIONS);
  if (!limit.allowed) return { status: "error", message: limitDeniedMessage(limit) };

  const human = await humanTokenError(input.captchaToken, "pedido", { requiredWhereMandatory: true });
  if (human) return { status: "error", message: human };

  const storeLimits = await enforceLimits(
    [
      ...buildOrderLimits({ slug: input.slug, ip: await getClientIp(), phone: "" }),
      { scope: "pedido:mesa", identifier: input.tableCode.toLowerCase(), rule: { limit: 10, windowSeconds: 600 } },
    ],
    CHECKOUT_LIMIT_OPTIONS,
  );
  if (!storeLimits.allowed) return { status: "error", message: limitDeniedMessage(storeLimits) };

  const { data, error } = await callPublicRpc<{ public_id: string; order_number: number }[]>("create_table_order", {
    p_slug: input.slug,
    p_table_code: input.tableCode,
    p_customer_name: input.customerName,
    p_items: input.items,
    p_idempotency_key: input.idempotencyKey,
    p_observation: input.observation || null,
  });
  if (error) return { status: "error", message: friendlyOrderError(error.message) };
  const order = data?.[0];
  return order?.public_id
    ? { status: "success", publicId: order.public_id, orderNumber: order.order_number }
    : { status: "error", message: INVALID };
}
