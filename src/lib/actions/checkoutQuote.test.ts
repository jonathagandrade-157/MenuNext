import { beforeEach, describe, expect, it, vi } from "vitest";

// Fiação com dependências simuladas; a regra em si é do banco (supabase/pending/tests/checkout_quote.sql).
const h = vi.hoisted(() => ({ publicRpc: vi.fn(), ipLimit: vi.fn(), distance: vi.fn() }));
vi.mock("@/lib/publicRpc", () => ({ callPublicRpc: h.publicRpc }));
vi.mock("@/lib/rateLimit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rateLimit")>()),
  checkIpRateLimit: h.ipLimit,
}));
vi.mock("@/lib/actions/delivery-quote", () => ({ resolveDeliveryDistanceForOrder: h.distance }));

import { getCheckoutQuoteAction } from "./checkoutQuote";
import type { CheckoutQuoteRequest } from "@/lib/checkoutQuote";

const row = {
  subtotal: "50.00", item_subtotals: ["50.00"], discount_amount: "5.00", promotion_name: null, loyalty_discount: "0",
  delivery_fee: "0.00", total: "45.00", minimum_order_value: "20.00", fee_to_agree: false,
};
const address = { zip: "01001000", street: "Rua A", number: "1", neighborhood: "Centro", city: "Cidade", state: "SP" };
const request: CheckoutQuoteRequest = {
  slug: "loja-a",
  fulfillmentType: "delivery",
  items: [{ product_id: "p1", quantity: 2, addon_ids: [], observation: null }],
  delivery: address,
  couponCode: "DEZ",
  loyalty: null,
};

beforeEach(() => {
  h.publicRpc.mockReset().mockResolvedValue({ data: [row], error: null });
  h.ipLimit.mockReset().mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
  h.distance.mockReset().mockResolvedValue({ ok: true, distanceKm: 3 });
});

describe("getCheckoutQuoteAction", () => {
  it("devolve em números o que o banco calculou, sem geocodificar quando o banco não pede", async () => {
    expect(await getCheckoutQuoteAction(request)).toEqual({
      status: "ok",
      quote: {
        subtotal: 50, itemSubtotals: [50], discountAmount: 5, promotionName: null, loyaltyDiscount: 0,
        deliveryFee: 0, total: 45, minimumOrderValue: 20, feeToAgree: false, distanceKm: null,
      },
    });
    expect(h.distance).not.toHaveBeenCalled();
  });

  it("quando o banco pede a distância, calcula no servidor e cota de novo", async () => {
    h.publicRpc.mockResolvedValueOnce({ data: null, error: { message: "invalid_distance" } });
    const result = await getCheckoutQuoteAction(request);
    expect(result).toMatchObject({ status: "ok", quote: { distanceKm: 3 } });
    expect(h.publicRpc.mock.calls[1][1]).toMatchObject({ p_distance_km: 3 });
  });

  it("endereço incompleto e distância necessária: fica pendente, sem geocodificar", async () => {
    h.publicRpc.mockResolvedValue({ data: null, error: { message: "invalid_distance" } });
    expect(await getCheckoutQuoteAction({ ...request, delivery: { ...address, street: "" } })).toEqual({ status: "pending" });
    expect(h.distance).not.toHaveBeenCalled();
  });

  it("banco sem a função: avisa que não dá para mostrar a taxa", async () => {
    h.publicRpc.mockResolvedValue({ data: null, error: { message: "Could not find the function public.quote_checkout in the schema cache" } });
    expect(await getCheckoutQuoteAction(request)).toEqual({ status: "unavailable" });
  });

  it("fora da área: mensagem amigável", async () => {
    h.publicRpc.mockResolvedValue({ data: null, error: { message: "address_out_of_range" } });
    expect(await getCheckoutQuoteAction(request)).toEqual({ status: "error", message: expect.stringContaining("fora da área") });
  });

  it("corpo forjado ou limite estourado: o banco não é consultado", async () => {
    expect((await getCheckoutQuoteAction({ ...request, items: [] })).status).toBe("error");
    h.ipLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 30 });
    expect((await getCheckoutQuoteAction(request)).status).toBe("error");
    expect(h.publicRpc).not.toHaveBeenCalled();
  });
});
