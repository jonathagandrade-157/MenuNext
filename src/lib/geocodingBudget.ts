import { checkRateLimit } from "@/lib/rateLimit";

/**
 * Teto diário (UTC) das chamadas pagas ao mapa feitas pela consulta de entrega da vitrine, somando todas as lojas e
 * visitantes. O checkout não entra: ninguém pode deixar de comprar por causa deste teto.
 */
const DEFAULT_DAILY_LIMIT = 100;

/** Lido a cada chamada. Vazio = padrão; 0 desliga; o que não é número inteiro também desliga (na dúvida, não gasta). */
function dailyLimit(): number {
  const value = process.env.DELIVERY_LOOKUP_DAILY_GEOCODING_LIMIT?.trim();
  if (!value) return DEFAULT_DAILY_LIMIT;
  // 100000 é o máximo que rate_limit_hit aceita
  return /^\d+$/.test(value) ? Math.min(Number(value), 100_000) : 0;
}

/** Conta uma chamada no teto do dia. false = não chamar o mapa: teto atingido, desligado ou contador fora. */
export async function takeLookupGeocoding(): Promise<boolean> {
  const limit = dailyLimit();
  if (limit === 0) return false;
  const result = await checkRateLimit("consulta-entrega:dia", "todas", { limit, windowSeconds: 86_400 }, { failClosed: true });
  return result.allowed;
}
