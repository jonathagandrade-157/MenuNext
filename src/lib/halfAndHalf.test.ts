import { describe, expect, it } from "vitest";
import { buildBagItemKey, createBagItem, findBagProblems, removeAddonsFromBagItem } from "@/lib/bag";
import { buildOrderItemsPayload } from "@/lib/checkout";
import { isValidItemsShape } from "@/lib/checkoutInput";
import { halfName, halfPrice, loadHalfOptions, parseHalfSetting } from "@/lib/halfAndHalf";
import { rebuildBag } from "@/lib/repeatOrder";

const base = { productId: "a", name: "Calabresa", basePrice: 40, imageUrl: null, quantity: 1, observation: "", selectedAddons: [] };

describe("meio a meio", () => {
  it("maior valor ou média, como o banco: meio centavo para cima", () => {
    expect(halfPrice("highest", 40, [45.01])).toBe(45.01);
    expect(halfPrice("highest", 50, [45.01])).toBe(50);
    expect(halfPrice("average", 40, [45.01])).toBe(42.51);
    expect(halfPrice("average", 40, [45.01, 50])).toBe(45);
  });

  it("o nome é o mesmo que o banco grava", () => {
    expect(halfName("Calabresa", ["Mussarela"])).toBe("Meio a meio: Calabresa / Mussarela");
    expect(halfName("Calabresa", ["Mussarela", "Portuguesa"])).toBe("3 sabores: Calabresa / Mussarela / Portuguesa");
  });

  it("sabores diferentes são linhas diferentes; o pedido leva os ids, sem preço", () => {
    const half = createBagItem({ ...base, flavorIds: ["b"] });
    expect(half.key).not.toBe(createBagItem(base).key);
    expect(half.key).not.toBe(createBagItem({ ...base, flavorIds: ["c"] }).key);
    expect(buildBagItemKey("a", [], "")).toBe(createBagItem(base).key);
    expect(buildOrderItemsPayload([half])).toEqual([{ product_id: "a", quantity: 1, observation: null, addon_ids: [], flavor_ids: ["b"] }]);
    expect("flavor_ids" in buildOrderItemsPayload([createBagItem(base)])[0]).toBe(false);
    expect(removeAddonsFromBagItem(half, []).flavorIds).toEqual(["b"]);
  });

  it("formato aceito pelo servidor", () => {
    const item = { product_id: "a", quantity: 1, observation: null, addon_ids: [] };
    expect(isValidItemsShape([{ ...item, flavor_ids: ["b", "c", "d"] }])).toBe(true);
    for (const flavor_ids of ["b", [1], [""], ["b", "c", "d", "e"]]) {
      expect(isValidItemsShape([{ ...item, flavor_ids }])).toBe(false);
    }
  });

  it("sabor que acabou derruba a linha inteira", () => {
    const half = createBagItem({ ...base, flavorIds: ["b"] });
    expect(findBagProblems([half], { productIds: ["a", "b"], addonIds: [], groupMin: {} })).toEqual([]);
    expect(findBagProblems([half], { productIds: ["a"], addonIds: [], groupMin: {} })).toMatchObject([{ productGone: true }]);
  });

  it("pedir de novo não vira pizza de um sabor só: pede para montar de novo", () => {
    const line = { product_id: "a", product_name: "Meio a meio: Calabresa / Mussarela", unit_price: 45, quantity: 1, observation: null, addons: [], flavor_ids: ["b"] };
    const out = rebuildBag([line], [{ id: "a", name: "Calabresa", price: 40, imageUrl: null, groups: [] }]);
    expect(out.items).toEqual([]);
    expect(out.notes).toEqual(["Meio a meio: Calabresa / Mussarela ficou de fora: monte os sabores de novo no cardápio."]);
  });
});

describe("oferta na vitrine", () => {
  const client = (rule: unknown, others: unknown) => {
    const chain = (result: unknown) => {
      const q: Record<string, unknown> = {};
      for (const method of ["select", "eq", "neq", "order"]) q[method] = () => q;
      q.maybeSingle = async () => result;
      q.then = (resolve: (v: unknown) => unknown) => resolve(result);
      return q;
    };
    return { from: (table: string) => chain(table === "category_half_rules" ? rule : others) } as never;
  };
  const product = { id: "a", category_id: "g" };

  it("sem regra, com erro ou sem outro sabor à venda, não oferece", async () => {
    const flavors = { data: [{ id: "b", name: "Mussarela", price: 45.01 }], error: null };
    expect(await loadHalfOptions(client({ data: null, error: null }, flavors), "r", product)).toBeNull();
    expect(await loadHalfOptions(client({ data: null, error: { message: "relation does not exist" } }, flavors), "r", product)).toBeNull();
    const rule = { data: { max_flavors: 3, price_rule: "average" }, error: null };
    expect(await loadHalfOptions(client(rule, { data: [], error: null }), "r", product)).toBeNull();
    expect(await loadHalfOptions(client(rule, flavors), "r", product)).toEqual({ maxFlavors: 3, priceRule: "average", flavors: flavors.data });
  });
});

describe("configuração no painel", () => {
  it("desliga com vazio; ligar exige quantidade válida e regra escolhida", () => {
    expect(parseHalfSetting("", null)).toEqual({ ok: true, value: null });
    expect(parseHalfSetting("2", "average")).toEqual({ ok: true, value: { max_flavors: 2, price_rule: "average" } });
    for (const [max, rule] of [["2", null], ["2", ""], ["2", "soma"], ["1", "highest"], ["5", "highest"], ["x", "highest"]]) {
      expect(parseHalfSetting(max, rule).ok).toBe(false);
    }
  });
});
