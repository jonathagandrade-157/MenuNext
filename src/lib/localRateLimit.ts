import type { RateLimitResult, RateLimitRule } from "@/lib/rateLimit";

/**
 * Contador de emergência na memória desta instância, usado só quando o contador do banco não responde e recusar todo
 * mundo seria pior (login). Não é compartilhado entre instâncias: reduz o abuso, não substitui o contador do banco.
 */
const MAX_BUCKETS = 5000;
const buckets = new Map<string, { count: number; resetAt: number }>();

export function localRateLimitHit(bucket: string, rule: RateLimitRule, now = Date.now()): RateLimitResult {
  let entry = buckets.get(bucket);
  if (!entry || entry.resetAt <= now) {
    buckets.delete(bucket);
    if (buckets.size >= MAX_BUCKETS) {
      for (const [key, value] of buckets) if (value.resetAt <= now) buckets.delete(key);
      // Ainda cheio: tira o mais antigo, para a memória nunca crescer sem limite.
      if (buckets.size >= MAX_BUCKETS) buckets.delete(buckets.keys().next().value as string);
    }
    entry = { count: 0, resetAt: now + rule.windowSeconds * 1000 };
    buckets.set(bucket, entry);
  }
  entry.count += 1;
  return entry.count <= rule.limit
    ? { allowed: true, retryAfterSeconds: 0 }
    : { allowed: false, retryAfterSeconds: Math.ceil((entry.resetAt - now) / 1000) };
}

/** Consulta sem contar: o limite desse balde já foi atingido? Para contar só as FALHAS e barrar antes do trabalho caro. */
export function localRateLimitReached(bucket: string, rule: RateLimitRule, now = Date.now()): RateLimitResult {
  const entry = buckets.get(bucket);
  if (!entry || entry.resetAt <= now || entry.count < rule.limit) return { allowed: true, retryAfterSeconds: 0 };
  return { allowed: false, retryAfterSeconds: Math.ceil((entry.resetAt - now) / 1000) };
}
