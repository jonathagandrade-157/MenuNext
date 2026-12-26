/** JON-204: meio a meio. Espelha o cálculo do banco (`_half_and_half`) só para mostrar; quem cobra é o banco. */
import type { SupabaseClient } from "@supabase/supabase-js";

export type HalfPriceRule = "highest" | "average";

/** O que a página de um sabor oferece: a regra da categoria e os outros sabores à venda. */
export type HalfOptions = {
  maxFlavors: number;
  priceRule: HalfPriceRule;
  flavors: { id: string; name: string; price: number }[];
};

export const HALF_MAX_FLAVORS = 4;

export type HalfRule = { max_flavors: number; price_rule: HalfPriceRule };

/** Campos do formulário da categoria. "" em `halfMax` desliga; ligar exige escolher a regra (nenhuma vem marcada). */
export function parseHalfSetting(max: unknown, rule: unknown): { ok: true; value: HalfRule | null } | { ok: false; error: string } {
  if (max === "") return { ok: true, value: null };
  const flavors = Number(max);
  if (!Number.isInteger(flavors) || flavors < 2 || flavors > HALF_MAX_FLAVORS) return { ok: false, error: "Escolha quantos sabores." };
  if (rule !== "highest" && rule !== "average") return { ok: false, error: "Escolha como o preço do meio a meio é calculado." };
  return { ok: true, value: { max_flavors: flavors, price_rule: rule } };
}

export const HALF_RULE_TEXT: Record<HalfPriceRule, string> = {
  highest: "Vale o preço do sabor mais caro.",
  average: "O preço é a média dos sabores.",
};

export function halfPrice(rule: HalfPriceRule, basePrice: number, others: number[]): number {
  if (others.length === 0) return basePrice;
  const cents = [basePrice, ...others].map((price) => Math.round(price * 100));
  const value = rule === "highest" ? Math.max(...cents) : Math.round(cents.reduce((a, b) => a + b, 0) / cents.length);
  return value / 100;
}

export function halfName(baseName: string, others: string[]): string {
  if (others.length === 0) return baseName;
  const lead = others.length === 1 ? "Meio a meio" : `${others.length + 1} sabores`;
  return `${lead}: ${[baseName, ...others].join(" / ")}`;
}

/** Na dúvida (sem regra, erro, banco sem a migration), não oferece. */
export async function loadHalfOptions(
  supabase: SupabaseClient,
  restaurantId: string,
  product: { id: string; category_id: string }
): Promise<HalfOptions | null> {
  const rule = await supabase
    .from("category_half_rules")
    .select("max_flavors, price_rule")
    .eq("restaurant_id", restaurantId)
    .eq("category_id", product.category_id)
    .maybeSingle();
  if (rule.error || !rule.data) return null;
  const others = await supabase
    .from("products")
    .select("id, name, price")
    .eq("restaurant_id", restaurantId)
    .eq("category_id", product.category_id)
    .eq("is_available", true)
    .neq("id", product.id)
    .order("display_order")
    .order("name");
  if (others.error || !others.data?.length) return null;
  return {
    maxFlavors: Number(rule.data.max_flavors),
    priceRule: rule.data.price_rule as HalfPriceRule,
    flavors: others.data.map((f) => ({ id: String(f.id), name: String(f.name), price: Number(f.price) })),
  };
}
