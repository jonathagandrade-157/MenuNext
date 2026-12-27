"use server";

import { friendlyCourierError, isUuid } from "@/lib/courier";
import { callPublicRpc } from "@/lib/publicRpc";
import { dispatchWhatsAppSoon } from "@/lib/whatsappNotices";
import { checkIpRateLimit, limitDeniedMessage } from "@/lib/rateLimit";
import { requireInput } from "@/lib/actionInput";

export type CourierAdvanceResult = { ok: true } | { ok: false; error: string };

/** Entregador (sem conta): o código do link é a credencial; o banco confere atribuição, etapa e validade. */
export async function courierAdvanceAction(token: string, orderId: string, expectedStatus: string): Promise<CourierAdvanceResult> {
  requireInput([token, "text"], [orderId, "text"], [expectedStatus, "text"]);
  if (!isUuid(token) || !isUuid(orderId) || typeof expectedStatus !== "string" || expectedStatus.length > 20) {
    return { ok: false, error: friendlyCourierError("") };
  }
  const limit = await checkIpRateLimit("entregador:ip", { limit: 60, windowSeconds: 60 });
  if (!limit.allowed) return { ok: false, error: limitDeniedMessage(limit) };
  const { error } = await callPublicRpc("courier_advance", { p_token: token, p_order_id: orderId, p_expected_status: expectedStatus });
  if (!error) dispatchWhatsAppSoon(); // JON-215
  return error ? { ok: false, error: friendlyCourierError(error.message) } : { ok: true };
}
