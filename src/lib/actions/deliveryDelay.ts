"use server";

import { redirect } from "next/navigation";
import { checkIpRateLimit } from "@/lib/rateLimit";
import { getPublicDeliveryDelay } from "@/lib/deliveryDelayPublic";
import { DELAY_DURATION_OPTIONS, DELAY_EXTRA_OPTIONS, type DeliveryDelay } from "@/lib/deliveryDelay";
import { createClient } from "@/lib/supabase/server";
import { getMyRestaurant, redirectIfBlocked } from "@/lib/tenant";
import { requireInput } from "@/lib/actionInput";

export type ShiftDelayState = { delay: DeliveryDelay | null; baseMin: number | null; baseMax: number | null };
export type ShiftDelayResult = ({ ok: true } & ShiftDelayState) | { ok: false; error: string };

async function requireMember() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/cadastro");
  const restaurant = await getMyRestaurant(supabase);
  if (!restaurant) redirect("/onboarding/passo-1");
  return { supabase, restaurant };
}

async function readState(): Promise<ShiftDelayResult> {
  const { supabase, restaurant } = await requireMember();
  const { data, error } = await supabase
    .from("restaurant_delays")
    .select("extra_minutes, expires_at")
    .eq("restaurant_id", restaurant.id)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (error) return { ok: false, error: "Não foi possível consultar o prazo. Tente novamente." };
  return {
    ok: true,
    delay: data ? { extraMinutes: Number(data.extra_minutes), expiresAt: data.expires_at as string } : null,
    baseMin: restaurant.estimated_delivery_min_minutes,
    baseMax: restaurant.estimated_delivery_max_minutes,
  };
}

export async function getShiftDelayAction(): Promise<ShiftDelayResult> {
  return readState();
}

/** extraMinutes = 0 volta ao normal. A RPC confere que o usuário é membro (OWNER ou STAFF) da loja. */
export async function setShiftDelayAction(extraMinutes: number, durationMinutes: number): Promise<ShiftDelayResult> {
  requireInput([extraMinutes, "number"], [durationMinutes, "number"]);
  const validExtra = extraMinutes === 0 || (DELAY_EXTRA_OPTIONS as readonly number[]).includes(extraMinutes);
  if (!validExtra || !(DELAY_DURATION_OPTIONS as readonly number[]).includes(durationMinutes)) {
    return { ok: false, error: "Escolha uma das opções." };
  }
  const { supabase, restaurant } = await requireMember();
  await redirectIfBlocked(supabase);
  const { error } = await supabase.rpc("set_delivery_delay", {
    p_restaurant_id: restaurant.id,
    p_extra: extraMinutes,
    p_duration: durationMinutes,
  });
  if (error) return { ok: false, error: "Não foi possível mudar o prazo. Tente novamente." };
  return readState();
}

/** Checkout aberto: confere se o acréscimo mudou antes de o cliente confirmar. */
export async function getCheckoutDelayAction(slug: string): Promise<{ delay: DeliveryDelay | null } | null> {
  requireInput([slug, "text"]);
  if (typeof slug !== "string" || slug.length === 0 || slug.length > 80) return null;
  const limit = await checkIpRateLimit("prazo-checkout:ip", { limit: 30, windowSeconds: 60 });
  if (!limit.allowed) return null;
  return { delay: await getPublicDeliveryDelay(slug) };
}
