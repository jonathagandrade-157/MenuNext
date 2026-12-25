import { beforeEach, describe, expect, it, vi } from "vitest";

// Banco, limitador e mapa simulados; a decisão de geocodificar (delivery-quote) é a de verdade.
const h = vi.hoisted(() => ({ publicRpc: vi.fn(), ipLimit: vi.fn(), limit: vi.fn(), geocode: vi.fn(), store: vi.fn() }));
vi.mock("@/lib/publicRpc", () => ({ callPublicRpc: h.publicRpc }));
vi.mock("@/lib/rateLimit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rateLimit")>()),
  checkIpRateLimit: h.ipLimit,
  checkRateLimit: h.limit,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/store")>()),
  getPublicRestaurantBySlug: h.store,
}));
vi.mock("@/lib/geocoding", () => ({ geocodeAddress: h.geocode, isGeocodingConfigured: () => true }));

import { getCheckoutQuoteAction } from "./checkoutQuote";
import { lookupDeliveryAction, type DeliveryLookupRequest } from "./deliveryLookup";

const request: DeliveryLookupRequest = {
  slug: "loja-a",
  address: { zip: "01001000", street: "Rua A", number: "1", neighborhood: "Centro", city: "Cidade", state: "SP" },
  items: [],
};
const byDistance = { service_delivery: true, delivery_fee_method: "per_km", delivery_radius_km: 5, latitude: -23.5, longitude: -46.6 };
const row = { delivery_fee: "4.00", minimum_order_value: null, to_agree: false, free_delivery_threshold: null };
/** O banco pede a distância quando a loja cobra por km: sem ela, recusa com invalid_distance. */
const asksDistance = async (_name: string, args: { p_distance_km: number | null }) =>
  args.p_distance_km === null ? { data: null, error: { message: "invalid_distance" } } : { data: [row], error: null };

beforeEach(() => {
  vi.unstubAllEnvs();
  h.publicRpc.mockReset().mockImplementation(asksDistance);
  h.ipLimit.mockReset().mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
  h.limit.mockReset().mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
  h.geocode.mockReset().mockResolvedValue({ ok: true, point: { lat: -23.51, lng: -46.6 } });
  h.store.mockReset().mockResolvedValue(byDistance);
});

describe("teto diário de geocodificações da consulta da vitrine", () => {
  it("conta no dia, para todas as lojas, com 100 por padrão e falhando fechado", async () => {
    expect(await lookupDeliveryAction(request)).toMatchObject({ status: "ok", fee: 4 });
    expect(h.limit).toHaveBeenCalledExactlyOnceWith("consulta-entrega:dia", "todas", { limit: 100, windowSeconds: 86400 }, { failClosed: true });
    expect(h.geocode).toHaveBeenCalledTimes(1);
  });

  it("teto atingido ou contador fora: não chama o mapa", async () => {
    for (const denied of [{ allowed: false, retryAfterSeconds: 3600 }, { allowed: false, retryAfterSeconds: 0, unavailable: true }]) {
      h.limit.mockResolvedValue(denied);
      expect(await lookupDeliveryAction(request)).toEqual({ status: "unavailable" });
    }
    expect(h.geocode).not.toHaveBeenCalled();
  });

  it("o valor vem do ambiente; 0 desliga; valor inválido não gasta", async () => {
    vi.stubEnv("DELIVERY_LOOKUP_DAILY_GEOCODING_LIMIT", "7");
    await lookupDeliveryAction(request);
    expect(h.limit.mock.calls[0][2]).toEqual({ limit: 7, windowSeconds: 86400 });
    h.limit.mockClear();
    h.geocode.mockClear();
    for (const value of ["0", "-5", "muitos", "1.5"]) {
      vi.stubEnv("DELIVERY_LOOKUP_DAILY_GEOCODING_LIMIT", value);
      expect(await lookupDeliveryAction(request)).toEqual({ status: "unavailable" });
    }
    expect(h.limit).not.toHaveBeenCalled();
    expect(h.geocode).not.toHaveBeenCalled();
  });

  it("loja que não calcula distância não gasta o teto, mesmo com ele desligado", async () => {
    vi.stubEnv("DELIVERY_LOOKUP_DAILY_GEOCODING_LIMIT", "0");
    h.publicRpc.mockResolvedValue({ data: [row], error: null });
    expect(await lookupDeliveryAction(request)).toMatchObject({ status: "ok" });
    expect(h.limit).not.toHaveBeenCalled();
  });

  it("o checkout não entra no teto: com ele esgotado, continua geocodificando", async () => {
    vi.stubEnv("DELIVERY_LOOKUP_DAILY_GEOCODING_LIMIT", "0");
    h.limit.mockResolvedValue({ allowed: false, retryAfterSeconds: 3600 });
    const quote = {
      subtotal: "25", item_subtotals: ["25"], discount_amount: "0", promotion_name: null, loyalty_discount: "0",
      delivery_fee: "4", total: "29", minimum_order_value: null, fee_to_agree: false,
    };
    h.publicRpc.mockImplementation(async (_name, args) =>
      args.p_distance_km === null ? { data: null, error: { message: "invalid_distance" } } : { data: [quote], error: null });
    const result = await getCheckoutQuoteAction({
      slug: "loja-a", fulfillmentType: "delivery", delivery: request.address, couponCode: null, loyalty: null,
      items: [{ product_id: "p1", quantity: 1, addon_ids: [], observation: null }],
    });
    expect(result).toMatchObject({ status: "ok", quote: { deliveryFee: 4 } });
    expect(h.geocode).toHaveBeenCalledTimes(1);
    expect(h.limit).not.toHaveBeenCalled();
  });
});
