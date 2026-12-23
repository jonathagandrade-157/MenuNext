import type { SupabaseClient } from "@supabase/supabase-js";
import { STATIONS, type Station } from "@/lib/kds";

/** Estações que a loja configurou. Vazio também quando a migration não foi aplicada: cozinha única, como antes. */
export async function getConfiguredStations(supabase: SupabaseClient, restaurantId: string): Promise<Station[]> {
  const { data, error } = await supabase.from("categories").select("station").eq("restaurant_id", restaurantId).not("station", "is", null);
  if (error || !data?.length) return [];
  const used = new Set(data.map((row) => row.station as string));
  // Itens de categoria sem estação vão para a cozinha, então ela sempre aparece quando há estações.
  return STATIONS.filter((station) => station === "kitchen" || used.has(station));
}
