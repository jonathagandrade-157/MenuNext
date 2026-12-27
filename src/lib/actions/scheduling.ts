"use server";

import { revalidatePath } from "next/cache";
import { friendlySchedulingError, validateScheduling, type SchedulingSettings } from "@/lib/scheduling";
import { requireOwnerAction } from "@/lib/tenant";
import { requireInput } from "@/lib/actionInput";

export type SaveSchedulingResult = { ok: true } | { ok: false; error: string };

export async function saveSchedulingAction(settings: SchedulingSettings): Promise<SaveSchedulingResult> {
  requireInput([settings, "object"]);
  const { supabase } = await requireOwnerAction();
  if (!settings || !Array.isArray(settings.closedDates)) return { ok: false, error: "Revise os campos." };
  const invalid = validateScheduling(settings);
  if (invalid) return { ok: false, error: invalid };
  const { error } = await supabase.rpc("set_scheduling_settings", {
    p_enabled: settings.enabled === true,
    p_slot_minutes: settings.slotMinutes,
    p_capacity: settings.capacity,
    p_min_notice: settings.minNoticeMinutes,
    p_max_days: settings.maxDaysAhead,
    p_kitchen_lead: settings.kitchenLeadMinutes,
    p_closed_dates: settings.closedDates,
  });
  if (error) return { ok: false, error: friendlySchedulingError(error.message) };
  revalidatePath("/painel/horarios");
  return { ok: true };
}
