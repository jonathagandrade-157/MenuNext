/** Fidelidade (JON-207): regras puras da loja e do painel. */
export type LoyaltySettings = { enabled: boolean; ordersRequired: number; rewardValue: number; minOrderValue: number };

export const DEFAULT_LOYALTY: LoyaltySettings = { enabled: false, ordersRequired: 10, rewardValue: 10, minOrderValue: 0 };

export function validateLoyalty(s: LoyaltySettings): string | null {
  if (!Number.isInteger(s.ordersRequired) || s.ordersRequired < 2 || s.ordersRequired > 50) return "Pedidos para ganhar: de 2 a 50.";
  if (!Number.isFinite(s.rewardValue) || s.rewardValue <= 0 || s.rewardValue > 1000) return "Valor do desconto: maior que zero e até R$ 1.000.";
  if (!Number.isFinite(s.minOrderValue) || s.minOrderValue < 0 || s.minOrderValue > 100000) return "Pedido mínimo para usar: informe zero ou mais.";
  return null;
}

/** Regra da loja e progresso deste aparelho. */
export type LoyaltyStatus = { ordersRequired: number; rewardValue: number; minOrderValue: number; stamps: number; available: number };

export const isLoyaltyToken = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f-]{36}$/.test(value);

export const loyaltyStorageKey = (slug: string) => `menunext-fidelidade-${slug}`;

/** Quanto o benefício abate: nunca mais que os itens já com o outro desconto. */
export function loyaltyDiscountFor(status: LoyaltyStatus | null, redeem: boolean, subtotal: number, otherDiscount: number): number {
  if (!redeem || !status || status.available < 1 || subtotal < status.minOrderValue) return 0;
  return Math.max(0, Math.round(Math.min(status.rewardValue, subtotal - otherDiscount) * 100) / 100);
}

export function friendlyLoyaltyError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("not_authorized") || m.includes("not_authenticated")) return "Só o dono da loja muda a fidelidade.";
  return "Não foi possível salvar a fidelidade. Tente novamente.";
}
