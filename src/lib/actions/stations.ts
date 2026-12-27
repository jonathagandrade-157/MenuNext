"use server";

import { isUuid } from "@/lib/courier";
import { parseStation } from "@/lib/kds";
import { normalizeOrderFields, type Order } from "@/lib/orders";
import { createClient } from "@/lib/supabase/server";
import { requireInput } from "@/lib/actionInput";

export type StationReadyResult = { ok: true; order: Order } | { ok: false; error: string; conflict: boolean };

/** Equipe ou dono marca a parte de uma estação. O vínculo com a loja e a etapa são conferidos no banco. */
export async function markStationReadyAction(orderId: string, station: string): Promise<StationReadyResult> {
  requireInput([orderId, "text"], [station, "text"]);
  const parsed = parseStation(station);
  if (!isUuid(orderId) || !parsed) return { ok: false, error: "Não foi possível concluir. Tente novamente.", conflict: false };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("mark_station_ready", { p_order_id: orderId, p_station: parsed });
  if (error || !data) {
    const conflict = error?.message.includes("status_conflict") ?? false;
    return {
      ok: false,
      conflict,
      error: conflict ? "O pedido mudou de status. A tela foi atualizada." : "Não foi possível concluir. Tente novamente.",
    };
  }
  return { ok: true, order: normalizeOrderFields(data as Order) };
}
