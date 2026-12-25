import { describe, expect, it } from "vitest";
import { describeDelivery, type DeliveryAnswer } from "./deliveryLookup";

const base: DeliveryAnswer = { fee: 5, toAgree: false, minimum: null, freeAbove: null, subtotal: null };
const text = (patch: Partial<DeliveryAnswer>) => {
  const { headline, notes } = describeDelivery({ ...base, ...patch });
  return [headline, ...notes].join(" | ").replace(/\u00a0/g, " ");
};

describe("resposta da consulta de entrega", () => {
  it("diz a taxa, a combinar ou grátis", () => {
    expect(text({})).toMatch(/^Entregamos neste endereço: taxa de R\$ 5,00/);
    expect(text({ fee: 0 })).toContain("entrega grátis");
    expect(text({ toAgree: true, fee: 0 })).toContain("taxa combinada com a loja");
  });
  it("sem sacola avisa; com sacola diz para qual valor calculou", () => {
    expect(text({})).toContain("sacola está vazia");
    expect(text({ subtotal: 30 })).toContain("sua sacola de R$ 30,00");
  });
  it("quando a taxa depende da sacola, diz a condição", () => {
    expect(text({ freeAbove: 45 })).toContain("Grátis em pedidos a partir de R$ 45,00 em produtos");
    expect(text({ fee: 0, freeAbove: 45, subtotal: 50 })).toContain("porque a sacola chega a R$ 45,00");
    expect(text({ fee: 0 })).not.toContain("porque");
  });
  it("pedido mínimo, com quanto falta", () => {
    expect(text({ minimum: 40 })).toContain("Pedido mínimo na entrega: R$ 40,00.");
    expect(text({ minimum: 40, subtotal: 25 })).toContain("Faltam R$ 15,00");
    expect(text({ minimum: 40, subtotal: 40 })).not.toContain("Faltam");
    expect(text({ minimum: 0 })).not.toContain("mínimo");
  });
});
