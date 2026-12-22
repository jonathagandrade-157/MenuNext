"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getMyRestaurant } from "@/lib/tenant";

export type ShiftItem = { id: string; name: string; detail: string | null; available: boolean };
export type ShiftItemsResult = { ok: true; products: ShiftItem[]; addons: ShiftItem[] } | { ok: false; error: string };

/**
 * Produtos e adicionais da loja do membro logado, para pausar o que acabou sem sair dos pedidos. Só lê; a troca
 * de disponibilidade usa toggleProductAvailableAction/toggleAddonAvailableAction (liberadas ao STAFF).
 */
export async function listShiftItemsAction(): Promise<ShiftItemsResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/cadastro");
  const restaurant = await getMyRestaurant(supabase);
  if (!restaurant) redirect("/onboarding/passo-1");

  const [products, addons] = await Promise.all([
    supabase.from("products").select("id, name, is_available").eq("restaurant_id", restaurant.id).order("name"),
    supabase.from("addons").select("id, name, is_available, group:addon_groups(name)").eq("restaurant_id", restaurant.id).order("name"),
  ]);
  if (products.error || addons.error) return { ok: false, error: "Não foi possível carregar os itens. Tente novamente." };

  return {
    ok: true,
    products: products.data.map((p) => ({ id: p.id as string, name: p.name as string, detail: null, available: Boolean(p.is_available) })),
    addons: addons.data.map((a) => ({
      id: a.id as string,
      name: a.name as string,
      detail: (a.group as unknown as { name: string } | null)?.name ?? null,
      available: Boolean(a.is_available),
    })),
  };
}
