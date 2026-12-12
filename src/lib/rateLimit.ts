import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { createAdminClient, isAdminConfigured } from "@/lib/supabase/admin";
import { pickClientIp } from "@/lib/clientIp";

export { pickClientIp };

/**
 * Limite de tentativas por IP / conta (login, cadastro, pedidos da loja pública, cupons, cálculo de frete).
 * O contador vive no banco (rate_limit_hit, só service_role) porque funções serverless não compartilham
 * memória.
 *
 * Por padrão falha ABERTO (login, cadastro, prévia de promoção, frete): se o contador cair, o site segue de pé e
 * o Supabase Auth/o banco continuam validando. Pedido público e cupom usam `{ failClosed: true }`: sem contador
 * não há como provar que o limite foi respeitado, então a tentativa é recusada (`unavailable: true`) em vez de
 * liberar pedidos. A trava do banco (guard_online_order_flood) segue valendo de qualquer jeito.
 */

export type RateLimitRule = { limit: number; windowSeconds: number };
export type RateLimitResult = { allowed: boolean; retryAfterSeconds: number; unavailable?: boolean };
export type RateLimitOptions = { failClosed?: boolean };

function counterDown(options: RateLimitOptions | undefined, reason: string): RateLimitResult {
  if (options?.failClosed) {
    console.error(`rate_limit_hit ${reason} (recusando: caminho protegido)`);
    return { allowed: false, retryAfterSeconds: 0, unavailable: true };
  }
  console.error(`rate_limit_hit ${reason} (liberando)`);
  return { allowed: true, retryAfterSeconds: 0 };
}

export async function getClientIp(): Promise<string> {
  const h = await headers();
  return pickClientIp(h.get("x-forwarded-for"), h.get("x-real-ip"));
}

/** Identificador estável e anônimo de um texto (ex.: e-mail), para não guardar dado pessoal no contador. */
export function hashIdentifier(value: string): string {
  return createHash("sha256").update(value.trim().toLowerCase()).digest("hex").slice(0, 32);
}

export async function checkRateLimit(
  scope: string,
  identifier: string,
  rule: RateLimitRule,
  options?: RateLimitOptions,
): Promise<RateLimitResult> {
  if (!isAdminConfigured()) {
    return options?.failClosed ? counterDown(options, "sem credencial de servidor") : { allowed: true, retryAfterSeconds: 0 };
  }
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc("rate_limit_hit", {
      p_bucket: `${scope}:${identifier}`.slice(0, 200),
      p_limit: rule.limit,
      p_window_seconds: rule.windowSeconds,
    });
    if (error) return counterDown(options, `falhou: ${error.message}`);
    const row = (data as { is_allowed: boolean; retry_after: number }[] | null)?.[0];
    if (!row || typeof row.is_allowed !== "boolean") return counterDown(options, "sem resposta");
    return { allowed: row.is_allowed, retryAfterSeconds: Number(row.retry_after) || 0 };
  } catch (e) {
    return counterDown(options, `indisponível: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Atalho: limita pelo IP de quem chamou. */
export async function checkIpRateLimit(scope: string, rule: RateLimitRule, options?: RateLimitOptions): Promise<RateLimitResult> {
  // o IP vira hash antes de ir para o balde (o contador guarda o balde em texto; ele expira em 1 dia)
  return checkRateLimit(scope, hashIdentifier(await getClientIp()), rule, options);
}

/** Mensagem para o usuário, em minutos arredondados para cima ("1 minuto", "5 minutos"). */
export function tooManyAttemptsMessage(retryAfterSeconds: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `Muitas tentativas seguidas. Aguarde ${minutes} ${minutes === 1 ? "minuto" : "minutos"} e tente novamente.`;
}

/** Contador fora do ar num caminho que falha fechado (pedido, cupom): nada foi gravado, pode tentar de novo. */
export function limitUnavailableMessage(): string {
  return "Não conseguimos confirmar agora. Nada foi registrado; tente novamente em instantes.";
}

/** Mensagem certa para uma recusa de limite: espera (limite estourado) ou indisponibilidade (contador fora). */
export function limitDeniedMessage(result: { retryAfterSeconds: number; unavailable?: boolean }): string {
  return result.unavailable ? limitUnavailableMessage() : tooManyAttemptsMessage(result.retryAfterSeconds);
}
