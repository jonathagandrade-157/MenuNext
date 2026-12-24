import { describe, expect, it } from "vitest";
import { DEFAULT_LOYALTY, isLoyaltyToken, loyaltyDiscountFor, validateLoyalty } from "./loyalty";
import { discountLines } from "./promotions";

const status = { ordersRequired: 2, rewardValue: 15, minOrderValue: 20, stamps: 2, available: 1 };

describe("fidelidade", () => {
  it("começa desligada, com padrão válido", () => {
    expect(DEFAULT_LOYALTY.enabled).toBe(false);
    expect(validateLoyalty(DEFAULT_LOYALTY)).toBeNull();
    expect(validateLoyalty({ ...DEFAULT_LOYALTY, ordersRequired: 1 })).toContain("2 a 50");
    expect(validateLoyalty({ ...DEFAULT_LOYALTY, rewardValue: 0 })).toContain("maior que zero");
  });

  it("só abate com benefício disponível, mínimo atingido e nunca além dos itens", () => {
    expect(loyaltyDiscountFor(status, true, 40, 0)).toBe(15);
    expect(loyaltyDiscountFor(status, true, 40, 30)).toBe(10);
    expect(loyaltyDiscountFor(status, false, 40, 0)).toBe(0);
    expect(loyaltyDiscountFor(status, true, 19, 0)).toBe(0);
    expect(loyaltyDiscountFor({ ...status, available: 0 }, true, 40, 0)).toBe(0);
  });

  it("aceita só o código aleatório como identificação (telefone não serve)", () => {
    expect(isLoyaltyToken(crypto.randomUUID())).toBe(true);
    expect(isLoyaltyToken("11999990000")).toBe(false);
  });

  it("separa o desconto de fidelidade do cupom/promoção no resumo do pedido", () => {
    expect(discountLines({ coupon_code: null, promotion_name: "Terça", discount_amount: 20, loyalty_discount: 15 })).toEqual([
      { label: "Promoção Terça", amount: 5 },
      { label: "Fidelidade", amount: 15 },
    ]);
    expect(discountLines({ coupon_code: null, discount_amount: 15, loyalty_discount: 15 })).toEqual([{ label: "Fidelidade", amount: 15 }]);
    expect(discountLines({ coupon_code: "X", discount_amount: 0 })).toEqual([]);
  });
});
