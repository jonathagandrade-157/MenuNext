import { callPublicRpc } from "@/lib/publicRpc";
import type { ScheduleSlot } from "@/lib/scheduling";

/** Só no servidor. Desligado, sem vaga ou migration não aplicada: lista vazia (a loja segue como antes). */
export async function getScheduleSlots(slug: string): Promise<ScheduleSlot[]> {
  const { data } = await callPublicRpc<{ slot_start: string; slot_end: string }[]>("get_public_schedule_slots", { p_slug: slug });
  return (data ?? []).map((row) => ({ start: row.slot_start, end: row.slot_end }));
}

export async function getOrderSchedule(slug: string, publicId: string): Promise<string | null> {
  const { data } = await callPublicRpc<{ scheduled_for: string }[]>("get_public_order_schedule", { p_slug: slug, p_public_id: publicId });
  return data?.[0]?.scheduled_for ?? null;
}
