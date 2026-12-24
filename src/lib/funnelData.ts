import { createClient } from "@/lib/supabase/server";
import { FUNNEL_WINDOW_DAYS, type OrderFunnel } from "@/lib/funnel";

/** Só o dono. null: migration ainda não aplicada ou sem permissão — a tela apenas não mostra o funil. */
export async function getOrderFunnel(restaurantId: string): Promise<OrderFunnel | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_order_funnel", { p_restaurant_id: restaurantId, p_days: FUNNEL_WINDOW_DAYS });
  const row = (data as Record<string, number>[] | null)?.[0];
  if (error || !row) return null;
  return {
    visits: Number(row.visits),
    bags: Number(row.bags),
    checkouts: Number(row.checkouts),
    orders: Number(row.orders),
    outOfArea: Number(row.out_of_area),
    unavailable: Number(row.unavailable),
    failure: Number(row.failure),
    unclassified: Number(row.unclassified),
  };
}
