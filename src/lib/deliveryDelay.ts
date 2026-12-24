/** JON-201: acréscimo temporário no prazo. Funções puras, usadas no servidor e no cliente. */
import { formatOrderTime } from "@/lib/orders";

export const DELAY_EXTRA_OPTIONS = [10, 20, 30] as const;
export const DELAY_DURATION_OPTIONS = [30, 60, 120] as const;

export type DeliveryDelay = { extraMinutes: number; expiresAt: string };

export type Estimate = { min: number; max: number; busy: boolean };

/** Prazo que o cliente vê. Sem prazo cadastrado na loja não se inventa nenhum. */
export function adjustEstimate(min: number | null, max: number | null, delay: DeliveryDelay | null): Estimate | null {
  if (min === null || max === null) return null;
  const extra = delay?.extraMinutes ?? 0;
  return { min: min + extra, max: max + extra, busy: extra > 0 };
}

/** Horário (São Paulo) até quando o pedido foi prometido. */
export function promisedUntil(createdAt: string, maxMinutes: number): string {
  return formatOrderTime(new Date(new Date(createdAt).getTime() + maxMinutes * 60_000).toISOString());
}
