import { describe, expect, it } from "vitest";
import { isStationDone, itemsForStation, orderStations, parseStation, showsInStation } from "./kds";

const order = { order_items: [{ station: "bar" }, { station: "kitchen" }, { station: "kitchen" }], stations_done: ["bar"] };

describe("estações da cozinha", () => {
  it("lista as estações do pedido e o que já saiu", () => {
    expect(orderStations(order)).toEqual(["kitchen", "bar"]);
    expect(isStationDone(order, "bar")).toBe(true);
    expect(isStationDone(order, "kitchen")).toBe(false);
  });

  it("filtra por estação sem esconder loja sem estações", () => {
    expect(showsInStation(order, "other")).toBe(false);
    expect(showsInStation({ order_items: [{ station: null }] }, "bar")).toBe(true);
    expect(itemsForStation(order.order_items, "bar")).toHaveLength(1);
    expect(itemsForStation(order.order_items, null)).toHaveLength(3);
  });

  it("recusa estação desconhecida", () => {
    expect(parseStation("bar")).toBe("bar");
    expect(parseStation("")).toBeNull();
    expect(parseStation("admin")).toBeNull();
  });
});
