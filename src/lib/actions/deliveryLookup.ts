"use server";

import { resolveDeliveryDistanceForOrder, type DeliveryAddressInputForQuote } from "@/lib/actions/delivery-quote";
import { friendlyOrderError } from "@/lib/orderErrors";
import { callPublicRpc } from "@/lib/publicRpc";
import { checkIpRateLimit, tooManyAttemptsMessage } from "@/lib/rateLimit";
import { CHECKOUT_LIMITS, isValidItemsShape } from "@/lib/checkoutInput";
import { isMissingFunctionError, type CheckoutQuoteRow } from "@/lib/checkoutQuote";
import type { CreateOrderItemPayload } from "@/lib/checkout";
import type { DeliveryLookupResult } from "@/lib/deliveryLookup";
import { takeLookupGeocoding } from "@/lib/geocodingBudget";
import { requireInput } from "@/lib/actionInput";

export type DeliveryLookupRequest = { slug: string; address: DeliveryAddressInputForQuote; items: CreateOrderItemPayload[] };

type DeliveryRow = {
  delivery_fee: number | string | null;
  minimum_order_value: number | string | null;
  to_agree: boolean;
  free_delivery_threshold: number | string | null;
};

const INVALID: DeliveryLookupResult = { status: "error", message: "Não foi possível consultar. Atualize a página." };
const money = (value: number | string | null) => (value === null ? null : Number(value));
const short = (value: unknown, max: number) => typeof value === "string" && value.length <= max;

/** Server Action é chamável com qualquer corpo: tipo e tamanho conferidos antes de limite e banco. */
function isValidRequest(input: DeliveryLookupRequest): boolean {
  if (!input || !short(input.slug, CHECKOUT_LIMITS.slug) || !input.slug) return false;
  const { zip, street, number, neighborhood, city, state } = input.address ?? {};
  if (![zip, street, number, neighborhood, city, state].every((v) => short(v, CHECKOUT_LIMITS.addressField))) return false;
  if (!neighborhood.trim() || !Array.isArray(input.items)) return false;
  return input.items.length === 0 || isValidItemsShape(input.items);
}

/**
 * "Entrega no meu endereço?" na vitrine. Só lê. O endereço serve para a resposta e não é gravado em tabela, evento
 * nem log. A taxa é a do banco: sem sacola, quote_delivery; com sacola, a mesma quote_checkout do checkout.
 */
export async function lookupDeliveryAction(input: DeliveryLookupRequest): Promise<DeliveryLookupResult> {
  requireInput([input, "object"]);
  if (!isValidRequest(input)) return INVALID;

  const limit = await checkIpRateLimit("consulta-entrega:ip", { limit: 20, windowSeconds: 60 });
  if (!limit.allowed) return { status: "error", message: tooManyAttemptsMessage(limit.retryAfterSeconds) };

  const { slug, address, items } = input;
  const quote = (distanceKm: number | null) =>
    callPublicRpc<DeliveryRow[]>("quote_delivery", { p_slug: slug, p_neighborhood: address.neighborhood, p_distance_km: distanceKm });

  let distanceKm: number | null = null;
  let response = await quote(null);

  if (response.error?.message.includes("invalid_distance")) {
    if (![address.street, address.number, address.city].every((v) => v.trim())) return { status: "incomplete" };
    // Geocodificar é chamada externa paga: mesmo limite do checkout.
    const geocoding = await checkIpRateLimit("frete:ip", { limit: 30, windowSeconds: 60 });
    if (!geocoding.allowed) return { status: "error", message: tooManyAttemptsMessage(geocoding.retryAfterSeconds) };
    const distance = await resolveDeliveryDistanceForOrder(slug, address, takeLookupGeocoding);
    if (!distance.ok) return distance.overBudget ? { status: "unavailable" } : { status: "error", message: distance.message };
    distanceKm = distance.distanceKm;
    response = await quote(distanceKm);
  }

  if (response.error) {
    if (isMissingFunctionError(response.error.message)) return { status: "unavailable" };
    if (response.error.message.includes("address_out_of_range")) return { status: "out_of_area" };
    return { status: "error", message: friendlyOrderError(response.error.message) };
  }
  const row = response.data?.[0];
  if (!row) return INVALID;

  const answer: DeliveryLookupResult = {
    status: "ok",
    fee: money(row.delivery_fee),
    toAgree: row.to_agree === true,
    minimum: money(row.minimum_order_value),
    freeAbove: money(row.free_delivery_threshold),
    subtotal: null,
    bagNote: null,
  };
  if (items.length === 0) return answer;

  const withBag = await callPublicRpc<CheckoutQuoteRow[]>("quote_checkout", {
    p_slug: slug,
    p_fulfillment_type: "delivery",
    p_items: items,
    p_neighborhood: address.neighborhood,
    p_distance_km: distanceKm,
    p_coupon_code: null,
    p_loyalty_token: null,
    p_redeem: false,
  });
  const bag = withBag.data?.[0];
  if (!bag) {
    const reason = withBag.error ? friendlyOrderError(withBag.error.message) : "";
    return { ...answer, bagNote: `Não deu para considerar a sua sacola. ${reason}`.trim() };
  }
  return {
    ...answer,
    fee: money(bag.delivery_fee),
    toAgree: bag.fee_to_agree === true,
    minimum: money(bag.minimum_order_value),
    subtotal: Number(bag.subtotal),
  };
}
