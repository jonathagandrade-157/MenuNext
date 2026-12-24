import { describe, expect, it } from "vitest";
import {
  CHECKOUT_OBSERVATION_MAX_LENGTH,
  CUSTOMER_NAME_MAX_LENGTH,
  buildOrderItemsPayload,
  formatStoreAddress,
  fulfillmentOptions,
  minimumOrderFor,
  generateIdempotencyKey,
  isDeliveryFeeToAgree,
  validateChangeFor,
  validateCheckoutObservation,
  validateCustomerName,
  toNationalPhone, validateCustomerPhone,
  validateDeliveryAddress,
} from "./checkout";
import type { BagItem } from "./bag";
import { friendlyOrderError } from "./orderErrors";

describe("validateCustomerName — TESTE A (válido) / TESTE B (nome ausente)", () => {
  it("TESTE A: aceita nome válido", () => {
    expect(validateCustomerName("Maria Silva")).toEqual({ ok: true });
  });

  it("TESTE B: rejeita nome vazio ou só espaços", () => {
    expect(validateCustomerName("").ok).toBe(false);
    expect(validateCustomerName("   ").ok).toBe(false);
  });

  it(`rejeita nome com mais de ${CUSTOMER_NAME_MAX_LENGTH} caracteres`, () => {
    expect(validateCustomerName("a".repeat(CUSTOMER_NAME_MAX_LENGTH + 1)).ok).toBe(false);
  });

  it(`aceita nome com exatamente ${CUSTOMER_NAME_MAX_LENGTH} caracteres`, () => {
    expect(validateCustomerName("a".repeat(CUSTOMER_NAME_MAX_LENGTH)).ok).toBe(true);
  });
});

describe("validateCustomerPhone — TESTE C (telefone ausente/inválido)", () => {
  it("aceita telefone válido com ou sem formatação", () => {
    expect(validateCustomerPhone("11987654321")).toEqual({ ok: true });
    expect(validateCustomerPhone("(11) 98765-4321")).toEqual({ ok: true });
    expect(validateCustomerPhone("1132654321")).toEqual({ ok: true }); // fixo, 10 dígitos
  });

  it("TESTE C: rejeita telefone vazio", () => {
    expect(validateCustomerPhone("").ok).toBe(false);
  });

  it("TESTE C: rejeita telefone com poucos dígitos", () => {
    expect(validateCustomerPhone("1234567").ok).toBe(false);
  });

  it("TESTE C: rejeita telefone com dígitos demais", () => {
    expect(validateCustomerPhone("119876543210").ok).toBe(false);
  });
});

describe("validateDeliveryAddress — TESTE D (entrega sem endereço)", () => {
  const valid = {
    zip: "01310-100",
    street: "Rua das Flores",
    number: "123",
    neighborhood: "Centro",
    city: "São Paulo",
    state: "SP",
  };

  it("aceita endereço completo", () => {
    expect(validateDeliveryAddress(valid)).toEqual({ ok: true });
  });

  it("TESTE D: rejeita sem CEP (ou CEP incompleto)", () => {
    expect(validateDeliveryAddress({ ...valid, zip: "" }).ok).toBe(false);
    expect(validateDeliveryAddress({ ...valid, zip: "01310" }).ok).toBe(false);
  });

  it("TESTE D: rejeita sem rua", () => {
    expect(validateDeliveryAddress({ ...valid, street: "" }).ok).toBe(false);
  });

  it("TESTE D: rejeita sem número", () => {
    expect(validateDeliveryAddress({ ...valid, number: "" }).ok).toBe(false);
  });

  it("TESTE D: rejeita sem bairro", () => {
    expect(validateDeliveryAddress({ ...valid, neighborhood: "" }).ok).toBe(false);
  });

  it("TESTE D: rejeita sem cidade", () => {
    expect(validateDeliveryAddress({ ...valid, city: "" }).ok).toBe(false);
  });

  it("TESTE D: rejeita sem estado", () => {
    expect(validateDeliveryAddress({ ...valid, state: "" }).ok).toBe(false);
  });
});

describe("validateChangeFor — TESTE G (dinheiro com troco inválido)", () => {
  it("aceita null (sem troco / valor exato)", () => {
    expect(validateChangeFor(null, 50)).toEqual({ ok: true });
  });

  it("aceita troco maior ou igual ao total", () => {
    expect(validateChangeFor(50, 50)).toEqual({ ok: true });
    expect(validateChangeFor(100, 50)).toEqual({ ok: true });
  });

  it("TESTE G: rejeita troco menor que o total", () => {
    expect(validateChangeFor(20, 50).ok).toBe(false);
  });

  it("TESTE G: rejeita troco negativo", () => {
    expect(validateChangeFor(-10, 50).ok).toBe(false);
  });
});

describe("validateCheckoutObservation", () => {
  it("aceita observação vazia (opcional)", () => {
    expect(validateCheckoutObservation("")).toEqual({ ok: true });
  });

  it(`rejeita observação com mais de ${CHECKOUT_OBSERVATION_MAX_LENGTH} caracteres`, () => {
    expect(validateCheckoutObservation("a".repeat(CHECKOUT_OBSERVATION_MAX_LENGTH + 1)).ok).toBe(false);
  });
});

describe("buildOrderItemsPayload — nunca inclui preço/subtotal, só a intenção de compra", () => {
  it("mapeia itens da sacola para o payload da RPC create_order", () => {
    const items: BagItem[] = [
      {
        key: "p1::a1,a2::",
        productId: "p1",
        name: "Produto 1",
        basePrice: 20,
        imageUrl: null,
        quantity: 2,
        observation: "sem cebola",
        selectedAddons: [
          { groupId: "g1", addonId: "a1", name: "Addon 1", price: 2 },
          { groupId: "g1", addonId: "a2", name: "Addon 2", price: 3 },
        ],
        subtotal: 50,
      },
    ];

    expect(buildOrderItemsPayload(items)).toEqual([
      { product_id: "p1", quantity: 2, observation: "sem cebola", addon_ids: ["a1", "a2"] },
    ]);
  });

  it("observação vazia vira null", () => {
    const items: BagItem[] = [
      {
        key: "p1::::",
        productId: "p1",
        name: "Produto 1",
        basePrice: 20,
        imageUrl: null,
        quantity: 1,
        observation: "",
        selectedAddons: [],
        subtotal: 20,
      },
    ];
    expect(buildOrderItemsPayload(items)[0].observation).toBeNull();
  });

  it("nunca inclui campos de preço no payload", () => {
    const items: BagItem[] = [
      {
        key: "p1::::",
        productId: "p1",
        name: "Produto 1",
        basePrice: 999,
        imageUrl: null,
        quantity: 1,
        observation: "",
        selectedAddons: [],
        subtotal: 0.01,
      },
    ];
    const payload = buildOrderItemsPayload(items)[0] as Record<string, unknown>;
    expect(payload.price).toBeUndefined();
    expect(payload.subtotal).toBeUndefined();
    expect(payload.basePrice).toBeUndefined();
  });
});

describe("generateIdempotencyKey", () => {
  it("gera chaves diferentes a cada chamada", () => {
    const a = generateIdempotencyKey();
    const b = generateIdempotencyKey();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThan(0);
  });
});

describe("isDeliveryFeeToAgree", () => {
  it("loja sem taxa configurada: entrega a combinar, não grátis", () => {
    expect(isDeliveryFeeToAgree(null, 0)).toBe(true);
    expect(isDeliveryFeeToAgree(0, 0)).toBe(false); // taxa zero informada pela loja é grátis mesmo
    expect(isDeliveryFeeToAgree(null, 7)).toBe(false); // veio de taxa por bairro
  });
});

describe("JON-231: entrega ou retirada", () => {
  it("oferece só o que a loja ligou, entrega primeiro", () => {
    expect(fulfillmentOptions(true, true)).toEqual(["delivery", "pickup"]);
    expect(fulfillmentOptions(true, false)).toEqual(["delivery"]);
    expect(fulfillmentOptions(false, true)).toEqual(["pickup"]);
    expect(fulfillmentOptions(false, false)).toEqual([]);
  });

  it("pedido mínimo vale só para entrega, como em create_order", () => {
    expect(minimumOrderFor("delivery", 20)).toBe(20);
    expect(minimumOrderFor("pickup", 20)).toBeNull();
    expect(minimumOrderFor("delivery", null)).toBeNull();
  });

  it("monta o endereço da loja sem inventar partes que faltam", () => {
    expect(
      formatStoreAddress({
        address_street: "Rua das Amostras", address_number: "100", address_complement: "Loja 2",
        address_neighborhood: "Centro", address_city: "Cidade Teste", address_state: "SP", address_zip: "01001000",
      }),
    ).toBe("Rua das Amostras, 100 - Loja 2, Centro, Cidade Teste/SP, CEP 01001-000");
    expect(
      formatStoreAddress({
        address_street: " Rua Curta ", address_number: null, address_complement: "",
        address_neighborhood: null, address_city: "Cidade Teste", address_state: null, address_zip: null,
      }),
    ).toBe("Rua Curta, Cidade Teste");
  });

  it("sem rua não há endereço para mostrar", () => {
    expect(formatStoreAddress(null)).toBeNull();
    expect(
      formatStoreAddress({
        address_street: null, address_number: "1", address_complement: null,
        address_neighborhood: "Centro", address_city: "Cidade", address_state: "SP", address_zip: null,
      }),
    ).toBeNull();
  });
});

describe("JON-231: recusas de modalidade dizem como resolver", () => {
  it("manda atualizar a página para ver as opções da loja", () => {
    expect(friendlyOrderError("delivery_not_available")).toBe("Esta loja não oferece entrega no momento. Atualize a página para ver as opções.");
    expect(friendlyOrderError("pickup_not_available")).toBe("Esta loja não oferece retirada no momento. Atualize a página para ver as opções.");
  });
});

describe("toNationalPhone — o preenchimento automático traz o +55", () => {
  it.each([
    ["+5511912345678", "11912345678"],
    ["+55 (11) 91234-5678", "(11) 91234-5678"],
    ["55 11 3234-5678", "11 3234-5678"],
  ])("tira o código do país de %s", (raw, national) => {
    expect(toNationalPhone(raw)).toBe(national);
    expect(validateCustomerPhone(toNationalPhone(raw))).toEqual({ ok: true });
  });
  it.each(["", "(11) 91234-5678", "55 99123-4567", "(55) 3222-1234", "+55 11 9"])("não mexe em %j (DDD 55 ou número incompleto)", (raw) => {
    expect(toNationalPhone(raw)).toBe(raw);
  });
  it("digitando o +55 tecla a tecla chega no mesmo número", () => {
    const typed = [..."+5511912345678"].reduce((value, key) => toNationalPhone(value + key), "");
    expect(typed).toBe("11912345678");
  });
});
