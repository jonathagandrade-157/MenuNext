"use server";

import { isLoyaltyToken, type LoyaltyStatus } from "@/lib/loyalty";
import { getPublicLoyalty } from "@/lib/loyaltyPublic";
import { checkIpRateLimit } from "@/lib/rateLimit";
import { requireInput } from "@/lib/actionInput";

/** Progresso do cartão DESTE aparelho: só quem tem o código aleatório consulta (nunca por telefone). */
export async function loyaltyStatusAction(slug: string, token: string): Promise<LoyaltyStatus | null> {
  requireInput([slug, "text"], [token, "text"]);
  if (typeof slug !== "string" || slug.length === 0 || slug.length > 80 || !isLoyaltyToken(token)) return null;
  const limit = await checkIpRateLimit("fidelidade:ip", { limit: 30, windowSeconds: 60 });
  if (!limit.allowed) return null;
  return getPublicLoyalty(slug, token);
}
