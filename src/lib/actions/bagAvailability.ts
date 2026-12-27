"use server";

import { HALF_MAX_FLAVORS } from "@/lib/halfAndHalf";
import { checkIpRateLimit } from "@/lib/rateLimit";
import { getPublicRestaurantBySlug } from "@/lib/store";
import { createClient } from "@/lib/supabase/server";
import type { BagAvailability } from "@/lib/bag";
import { requireInput } from "@/lib/actionInput";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validIds = (ids: unknown, max = 100): ids is string[] =>
  Array.isArray(ids) && ids.length <= max && ids.every((id) => typeof id === "string" && UUID.test(id));

/**
 * O que da sacola ainda está à venda (só leitura, dados públicos da loja). Qualquer falha devolve null, ou seja,
 * nenhum aviso: create_order continua recusando item pausado.
 */
export async function getBagAvailabilityAction(
  slug: string,
  wanted: { productIds: string[]; addonIds: string[]; groupIds: string[] }
): Promise<BagAvailability | null> {
  requireInput([slug, "text"], [wanted, "object"]);
  if (typeof slug !== "string" || slug.length === 0 || slug.length > 80) return null;
  const { productIds, addonIds, groupIds } = wanted ?? {};
  if (!validIds(productIds, 100 * HALF_MAX_FLAVORS) || !validIds(addonIds) || !validIds(groupIds)) return null;
  const limit = await checkIpRateLimit("disponibilidade-sacola:ip", { limit: 60, windowSeconds: 60 });
  if (!limit.allowed) return null;

  const supabase = await createClient();
  const restaurant = await getPublicRestaurantBySlug(supabase, slug);
  if (!restaurant) return null;

  // Os filtros por loja e disponibilidade são explícitos: um membro logado enxerga mais que o público pela RLS.
  const [products, groups, addons] = await Promise.all([
    supabase.from("products").select("id").eq("restaurant_id", restaurant.id).eq("is_available", true).in("id", productIds),
    supabase.from("addon_groups").select("id, min_selections").eq("restaurant_id", restaurant.id).eq("is_active", true).in("id", groupIds),
    supabase.from("addons").select("id, addon_group_id").eq("restaurant_id", restaurant.id).eq("is_available", true).in("id", addonIds),
  ]);
  if (products.error || groups.error || addons.error) return null;

  const groupMin = Object.fromEntries(groups.data.map((g) => [g.id as string, Number(g.min_selections)]));
  return {
    productIds: products.data.map((p) => p.id as string),
    addonIds: addons.data.filter((a) => (a.addon_group_id as string) in groupMin).map((a) => a.id as string),
    groupMin,
  };
}
