import { describe, expect, it } from "vitest";
import { courierAddress, courierNextAction, isUuid, mapsLink } from "./courier";

describe("entregador", () => {
  it("monta o endereço sem sobras e o link de mapas sem chave", () => {
    const address = courierAddress({ street: "Rua A", number: "10", complement: null, neighborhood: "Centro", city: "São Paulo", state: "SP" });
    expect(address).toBe("Rua A, 10 - Centro - São Paulo/SP");
    expect(mapsLink(address)).toBe("https://www.google.com/maps/search/?api=1&query=Rua%20A%2C%2010%20-%20Centro%20-%20S%C3%A3o%20Paulo%2FSP");
  });

  it("só oferece sair para entrega e entregar", () => {
    expect(courierNextAction("ready")).toBe("Saí para entrega");
    expect(courierNextAction("out_for_delivery")).toBe("Marcar como entregue");
    expect(["received", "preparing", "delivered", "cancelled"].map(courierNextAction)).toEqual([null, null, null, null]);
  });

  it("recusa código malformado", () => {
    expect(isUuid(crypto.randomUUID())).toBe(true);
    expect(isUuid("../painel")).toBe(false);
  });
});
