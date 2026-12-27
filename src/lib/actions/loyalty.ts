"use server";

import { revalidatePath } from "next/cache";
import { friendlyLoyaltyError, validateLoyalty, type LoyaltySettings } from "@/lib/loyalty";
import { requireOwnerAction } from "@/lib/tenant";
import { requireInput } from "@/lib/actionInput";

export type SaveLoyaltyResult = { ok: true } | { ok: false; error: string };

export async function saveLoyaltyAction(settings: LoyaltySettings): Promise<SaveLoyaltyResult> {
  requireInput([settings, "object"]);
  const { supabase } = await requireOwnerAction();
  if (!settings) return { ok: false, error: "Revise os campos." };
  const invalid = validateLoyalty(settings);
  if (invalid) return { ok: false, error: invalid };
  const { error } = await supabase.rpc("set_loyalty_settings", {
    p_enabled: settings.enabled === true,
    p_orders_required: settings.ordersRequired,
    p_reward_value: settings.rewardValue,
    p_min_order_value: settings.minOrderValue,
  });
  if (error) return { ok: false, error: friendlyLoyaltyError(error.message) };
  revalidatePath("/painel/marketing");
  return { ok: true };
}
