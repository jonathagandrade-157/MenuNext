"use server";

import { COURIER_NAME_MAX, friendlyCourierError, isUuid } from "@/lib/courier";
import { createClient } from "@/lib/supabase/server";
import { requireInput } from "@/lib/actionInput";

export type AssignCourierResult = { ok: true; token: string | null } | { ok: false; error: string };

/** Equipe ou dono atribui (nome vazio tira). O vínculo com a loja é conferido dentro de assign_courier. */
export async function assignCourierAction(orderId: string, courierName: string): Promise<AssignCourierResult> {
  requireInput([orderId, "text"], [courierName, "text"]);
  if (!isUuid(orderId) || typeof courierName !== "string" || courierName.length > COURIER_NAME_MAX * 2) {
    return { ok: false, error: friendlyCourierError("") };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("assign_courier", { p_order_id: orderId, p_courier_name: courierName });
  return error ? { ok: false, error: friendlyCourierError(error.message) } : { ok: true, token: (data as string | null) ?? null };
}
