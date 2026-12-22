import { callPublicRpc } from "@/lib/publicRpc";
import type { LoyaltyStatus } from "@/lib/loyalty";

/** Só no servidor. Desligada ou migration não aplicada: null (o checkout segue como antes). */
export async function getPublicLoyalty(slug: string, token: string | null = null): Promise<LoyaltyStatus | null> {
  const { data } = await callPublicRpc<
    { orders_required: number; reward_value: number | string; min_order_value: number | string; stamps: number; available: number }[]
  >("get_public_loyalty", { p_slug: slug, p_token: token });
  const row = data?.[0];
  return row
    ? {
        ordersRequired: row.orders_required,
        rewardValue: Number(row.reward_value),
        minOrderValue: Number(row.min_order_value),
        stamps: row.stamps,
        available: row.available,
      }
    : null;
}

export async function getPublicOrderLoyalty(slug: string, publicId: string): Promise<number> {
  const { data } = await callPublicRpc<number | string>("get_public_order_loyalty", { p_slug: slug, p_public_id: publicId });
  return Number(data ?? 0) || 0;
}
