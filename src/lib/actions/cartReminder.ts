"use server";

import { cartRemindersEnabled, dispatchCartRemindersSoon } from "@/lib/cartReminders";
import { callPublicRpc } from "@/lib/publicRpc";
import { checkIpRateLimit } from "@/lib/rateLimit";
import { isUuid } from "@/lib/courier";
import { requireInput } from "@/lib/actionInput";

/** Guarda (ou apaga) o pedido de lembrete marcado no checkout. Silencioso: nunca atrapalha a compra. */
export async function setCartReminderAction(slug: string, phone: string, consent: boolean): Promise<void> {
  requireInput([slug, "text"], [phone, "text"], [consent, "flag"]);
  if (!cartRemindersEnabled()) return;
  if (typeof slug !== "string" || slug.length > 80 || typeof phone !== "string" || phone.length > 25) return;
  const limit = await checkIpRateLimit("lembrete:ip", { limit: 20, windowSeconds: 600 });
  if (!limit.allowed) return;
  await callPublicRpc(consent === true ? "save_cart_reminder" : "forget_cart_reminder", { p_slug: slug, p_phone: phone });
  dispatchCartRemindersSoon();
}

/** "Não quero mais lembretes": vale mesmo com o recurso desligado depois. */
export async function optOutCartReminderAction(token: string): Promise<{ ok: boolean }> {
  requireInput([token, "text"]);
  if (!isUuid(token)) return { ok: false };
  const limit = await checkIpRateLimit("lembrete-recusa:ip", { limit: 20, windowSeconds: 600 });
  if (!limit.allowed) return { ok: false };
  const { data, error } = await callPublicRpc<boolean>("optout_cart_reminder", { p_token: token });
  return { ok: !error && data === true };
}
