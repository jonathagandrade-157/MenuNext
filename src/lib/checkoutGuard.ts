import { ipLimitKey } from "@/lib/clientIp";
import { checkRateLimit, hashIdentifier, type RateLimitOptions, type RateLimitRule } from "@/lib/rateLimit";

/**
 * Limites do checkout público ALÉM do limite por IP (que já existe em cada ação). Nenhum depende só de dado que o
 * visitante controla: o limite por loja vale para qualquer origem, o por IP + loja segura quem vem de um lugar só,
 * e o por telefone segura repetição do mesmo contato (o telefone pode ser trocado, por isso não é o único). O
 * último nível fica no banco (gatilho guard_online_order_flood), que vale mesmo se o contador do app cair.
 */
export type LimitSpec = { scope: string; identifier: string; rule: RateLimitRule };

const WINDOW = 600;

/**
 * Limites PROVISÓRIOS de homologação (10 minutos), em um só lugar. Não são decisão comercial: ajustar com métricas reais
 * (acompanhar com docs/operacao/metricas-antiabuso.sql). O gatilho do banco (migration 20261027010000) tem tetos próprios, mais altos:
 * 300 por loja e 15 por telefone.
 */
export const ORDER_LIMITS = {
  /** por IP, em qualquer loja (aplicado em orders.ts) */
  ip: { limit: 30, windowSeconds: WINDOW },
  /** por IP dentro de uma loja */
  storeIp: { limit: 15, windowSeconds: WINDOW },
  /** por loja, de qualquer origem */
  store: { limit: 120, windowSeconds: WINDOW },
  /** por telefone dentro de uma loja */
  phone: { limit: 8, windowSeconds: WINDOW },
} as const;
const STORE_SLUG = /^[a-z0-9][a-z0-9-]{0,59}$/;

/** Só slugs com cara de slug viram baldes (evita o visitante inventar milhares de baldes). */
export function normalizeStoreSlug(slug: string): string | null {
  const value = slug.trim().toLowerCase();
  return STORE_SLUG.test(value) ? value : null;
}

export function phoneDigits(phone: string): string {
  return phone.replace(/\D/g, "");
}

export function buildOrderLimits(input: { slug: string; ip: string; phone: string }): LimitSpec[] {
  const slug = normalizeStoreSlug(input.slug);
  if (!slug) return [];
  const specs: LimitSpec[] = [
    // o IP entra no balde só como hash (dado pessoal na menor forma possível; o balde expira em 1 dia)
    { scope: "pedido:loja-ip", identifier: `${slug}:${hashIdentifier(ipLimitKey(input.ip))}`, rule: ORDER_LIMITS.storeIp },
    { scope: "pedido:loja", identifier: slug, rule: ORDER_LIMITS.store },
  ];
  const digits = phoneDigits(input.phone);
  if (digits.length >= 10 && digits.length <= 13) {
    specs.push({
      scope: "pedido:fone",
      identifier: `${slug}:${hashIdentifier(digits.slice(-11))}`,
      rule: ORDER_LIMITS.phone,
    });
  }
  return specs;
}

export function buildCouponLimits(input: { slug: string }): LimitSpec[] {
  const slug = normalizeStoreSlug(input.slug);
  return slug ? [{ scope: "cupom:loja", identifier: slug, rule: { limit: 120, windowSeconds: 60 } }] : [];
}

export type EnforceResult = { allowed: true } | { allowed: false; retryAfterSeconds: number; unavailable?: boolean };

/**
 * Confere todos os limites em paralelo; basta um estourar para negar (devolve o maior tempo de espera). Com
 * `failClosed`, contador fora do ar também nega (`unavailable`), em vez de liberar.
 */
export async function enforceLimits(specs: LimitSpec[], options?: RateLimitOptions): Promise<EnforceResult> {
  const results = await Promise.all(specs.map((s) => checkRateLimit(s.scope, s.identifier, s.rule, options)));
  const denied = results.filter((r) => !r.allowed);
  if (denied.length === 0) return { allowed: true };
  const retryAfterSeconds = Math.max(...denied.map((r) => r.retryAfterSeconds));
  return denied.some((r) => r.unavailable)
    ? { allowed: false, retryAfterSeconds, unavailable: true }
    : { allowed: false, retryAfterSeconds };
}

/** Pedido público e cupom: sem contador, sem pedido (ver rateLimit.ts). */
export const CHECKOUT_LIMIT_OPTIONS: RateLimitOptions = { failClosed: true };
