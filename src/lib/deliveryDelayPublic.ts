import { callPublicRpc } from "@/lib/publicRpc";
import type { DeliveryDelay } from "@/lib/deliveryDelay";

/**
 * Leituras do cliente, só no servidor. Qualquer falha (inclusive a migration ainda não aplicada) vira "sem
 * acréscimo": a loja e o acompanhamento nunca deixam de abrir por causa do prazo.
 */
export async function getPublicDeliveryDelay(slug: string): Promise<DeliveryDelay | null> {
  const { data } = await callPublicRpc<{ extra_minutes: number; expires_at: string }[]>("get_public_delivery_delay", { p_slug: slug });
  const row = data?.[0];
  return row ? { extraMinutes: Number(row.extra_minutes), expiresAt: row.expires_at } : null;
}

export async function getPublicOrderPromise(
  slug: string,
  publicId: string
): Promise<{ min: number | null; max: number; createdAt: string } | null> {
  const { data } = await callPublicRpc<{ promised_min_minutes: number | null; promised_max_minutes: number | null; created_at: string }[]>(
    "get_public_order_promise",
    { p_slug: slug, p_public_id: publicId }
  );
  const row = data?.[0];
  if (!row || row.promised_max_minutes === null) return null;
  return { min: row.promised_min_minutes, max: row.promised_max_minutes, createdAt: row.created_at };
}
