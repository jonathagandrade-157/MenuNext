"use server";

import { checkIpRateLimit } from "@/lib/rateLimit";
import { callPublicRpc } from "@/lib/publicRpc";
import { rebuildBag, type RepeatOrderLine, type RepeatProduct } from "@/lib/repeatOrder";
import { getPublicProductDetail, getPublicRestaurantBySlug } from "@/lib/store";
import { getPublicAssetUrl } from "@/lib/storage/assets";
import { createClient } from "@/lib/supabase/server";
import type { BagItem } from "@/lib/bag";
import { requireInput } from "@/lib/actionInput";

export type RepeatOrderResult = { ok: true; items: BagItem[]; notes: string[] } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FAILED = { ok: false, error: "Não foi possível repetir o pedido agora. Monte a sacola pelo cardápio." } as const;

/** Só lê: a sacola volta para o navegador e create_order recalcula tudo quando o pedido for feito. */
export async function repeatOrderAction(slug: string, publicId: string): Promise<RepeatOrderResult> {
  requireInput([slug, "text"], [publicId, "text"]);
  if (typeof slug !== "string" || slug.length === 0 || slug.length > 80 || typeof publicId !== "string" || !UUID.test(publicId)) return FAILED;
  const limit = await checkIpRateLimit("repetir-pedido:ip", { limit: 20, windowSeconds: 60 });
  if (!limit.allowed) return FAILED;

  const { data, error } = await callPublicRpc<{ items: RepeatOrderLine[] }[]>("get_public_order_repeat", { p_slug: slug, p_public_id: publicId });
  const lines = data?.[0]?.items;
  if (error || !lines) return FAILED;

  const supabase = await createClient();
  const restaurant = await getPublicRestaurantBySlug(supabase, slug);
  if (!restaurant || restaurant.subscription_blocked) return FAILED;

  const ids = [...new Set(lines.flatMap((line) => (line.product_id ? [line.product_id] : [])))];
  const getImageUrl = (path: string) => getPublicAssetUrl(supabase, path);
  try {
    const details = await Promise.all(ids.map((id) => getPublicProductDetail(supabase, restaurant.id, id, getImageUrl)));
    const products: RepeatProduct[] = details.flatMap((p) =>
      p && p.is_available
        ? [{ id: p.id, name: p.name, price: p.price, imageUrl: p.images[0]?.url ?? null, groups: p.addonGroups }]
        : []
    );
    return { ok: true, ...rebuildBag(lines, products) };
  } catch {
    return FAILED;
  }
}
