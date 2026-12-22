import { describe, expect, it } from "vitest";
import { rebuildBag, type RepeatOrderLine, type RepeatProduct } from "./repeatOrder";

const burger: RepeatProduct = {
  id: "p1", name: "X-Burger", price: 28, imageUrl: null,
  groups: [{ id: "g1", name: "Extras", min_selections: 0, max_selections: 2, is_required: false, addons: [{ id: "queijo", name: "Queijo", price: 3 }] }],
};
const line: RepeatOrderLine = {
  product_id: "p1", product_name: "X-Burger", unit_price: 25, quantity: 2, observation: "sem cebola",
  addons: [{ addon_id: "bacon", addon_name: "Bacon", unit_price: 4 }, { addon_id: "queijo", addon_name: "Queijo", unit_price: 3 }],
};

describe("repetir pedido", () => {
  it("usa o preço de agora, avisa o que mudou e não inclui o que sumiu", () => {
    const { items, notes } = rebuildBag([line], [burger]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ quantity: 2, basePrice: 28, subtotal: 62, observation: "sem cebola" });
    expect(items[0].selectedAddons.map((a) => a.addonId)).toEqual(["queijo"]);
    expect(notes).toHaveLength(2);
    expect(notes.join(" ")).toMatch(/Bacon não está disponível.*X-Burger: o preço mudou/);
  });

  it("produto indisponível ou apagado fica de fora com aviso", () => {
    expect(rebuildBag([line], []).items).toEqual([]);
    expect(rebuildBag([{ ...line, product_id: null }], [burger]).notes).toEqual(["X-Burger não está disponível e ficou de fora."]);
  });

  it("grupo que virou obrigatório tira o item em vez de montar um pedido inválido", () => {
    const required = { ...burger, groups: [{ ...burger.groups[0], min_selections: 1, is_required: true }] };
    const { items, notes } = rebuildBag([{ ...line, addons: [] }], [required]);
    expect(items).toEqual([]);
    expect(notes[0]).toMatch(/escolha de novo/);
  });

  it("sem mudança não há aviso e linhas iguais somam", () => {
    const same = { ...line, unit_price: 28, addons: [] };
    const { items, notes } = rebuildBag([same, same], [burger]);
    expect(notes).toEqual([]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ quantity: 4, subtotal: 112 });
  });
});
