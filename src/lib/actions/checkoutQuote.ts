"use server";

import { resolveDeliveryDistanceForOrder } from "@/lib/actions/delivery-quote";
import { friendlyOrderError } from "@/lib/orderErrors";
import { callPublicRpc } from "@/lib/publicRpc";
import { checkIpRateLimit, tooManyAttemptsMessage } from "@/lib/rateLimit";
import { CHECKOUT_LIMITS, isValidItemsShape } from "@/lib/checkoutInput";
import { isLoyaltyToken } from "@/lib/loyalty";
import {
  isMissingFunctionError,
  parseQuoteRow,
  type CheckoutQuoteRequest,
  type CheckoutQuoteResult,
  type CheckoutQuoteRow,
} from "@/lib/checkoutQuote";
import { requireInput } from "@/lib/actionInput";

const INVALID: CheckoutQuoteResult = { status: "error", message: "Não foi possível calcular o total. Atualize a página." };

const short = (value: unknown, max: number) => typeof value === "string" && value.length <= max;

/** Server Action é chamável com qualquer corpo: tipo e tamanho conferidos antes de limite e banco. */
function isValidRequest(input: CheckoutQuoteRequest): boolean {
  if (!input || !short(input.slug, CHECKOUT_LIMITS.slug) || !input.slug) return false;
  if (!["delivery", "pickup", "dine_in"].includes(input.fulfillmentType)) return false;
  if (input.couponCode !== null && !short(input.couponCode, CHECKOUT_LIMITS.couponCode)) return false;
  if (input.delivery !== null) {
    const { zip, street, number, neighborhood, city, state } = input.delivery ?? {};
    if (![zip, street, number, neighborhood, city, state].every((v) => short(v, CHECKOUT_LIMITS.addressField))) return false;
  }
  return isValidItemsShape(input.items);
}

/** O total que o checkout mostra. Só lê: nada é gravado nem consumido (cupom, fidelidade). */
export async function getCheckoutQuoteAction(input: CheckoutQuoteRequest): Promise<CheckoutQuoteResult> {
  requireInput([input, "object"]);
  if (!isValidRequest(input)) return INVALID;

  const limit = await checkIpRateLimit("cotacao:ip", { limit: 90, windowSeconds: 60 });
  if (!limit.allowed) return { status: "error", message: tooManyAttemptsMessage(limit.retryAfterSeconds) };

  const delivery = input.fulfillmentType === "delivery" ? input.delivery : null;
  const loyalty = input.loyalty && isLoyaltyToken(input.loyalty.token) ? input.loyalty : null;
  const quote = (distanceKm: number | null) =>
    callPublicRpc<CheckoutQuoteRow[]>("quote_checkout", {
      p_slug: input.slug,
      p_fulfillment_type: input.fulfillmentType,
      p_items: input.items,
      p_neighborhood: delivery?.neighborhood || null,
      p_distance_km: distanceKm,
      p_coupon_code: input.couponCode,
      p_loyalty_token: loyalty?.token ?? null,
      p_redeem: loyalty?.redeem === true,
    });

  let distanceKm: number | null = null;
  let response = await quote(null);

  // O banco só pede a distância quando o bairro não tem taxa própria e a loja cobra por km ou limita o raio.
  if (response.error?.message.includes("invalid_distance")) {
    if (!delivery || ![delivery.street, delivery.number, delivery.neighborhood, delivery.city].every((v) => v.trim())) {
      return { status: "pending" };
    }
    // Geocodificar é chamada externa paga: limite próprio.
    const geocoding = await checkIpRateLimit("frete:ip", { limit: 30, windowSeconds: 60 });
    if (!geocoding.allowed) return { status: "error", message: tooManyAttemptsMessage(geocoding.retryAfterSeconds) };
    const distance = await resolveDeliveryDistanceForOrder(input.slug, delivery);
    if (!distance.ok) return { status: "error", message: distance.message };
    distanceKm = distance.distanceKm;
    response = await quote(distanceKm);
  }

  if (response.error) {
    if (isMissingFunctionError(response.error.message)) return { status: "unavailable" };
    return { status: "error", message: friendlyOrderError(response.error.message) };
  }
  const row = response.data?.[0];
  return row ? { status: "ok", quote: parseQuoteRow(row, distanceKm) } : INVALID;
}
