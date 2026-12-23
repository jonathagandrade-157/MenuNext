import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { createAdminClient, isAdminConfigured } from "@/lib/supabase/admin";
import { ipLimitKey, pickClientIp } from "@/lib/clientIp";
import { localRateLimitHit } from "@/lib/localRateLimit";

export { pickClientIp };

/**
 * Limite de tentativas por IP / conta (login, cadastro, pedidos da loja pública, cupons, cálculo de frete).
 * O contador vive no banco (rate_limit_hit, só service_role) porque funções serverless não compartilham
 * memória.
 *
 * O que acontece quando o contador não responde depende do risco de cada ação:
 * - `failClosed`: recusa (`unavailable: true`). Pedido, cupom, avaliação, cadastro, pedido de nova senha e frete por
 *   distância: criam registro, mandam e-mail ou geram custo.
 * - `localFallback`: conta na memória da instância. Login e gravação da nova senha: recusar deixaria todo lojista
 *   fora do painel, e liberar permitiria adivinhar senha.
 * - padrão: libera. Só para leitura de dado público e ação protegida por código aleatório; nunca para ação sensível.
 */

export type RateLimitRule = { limit: number; windowSeconds: number };
export type RateLimitResult = { allowed: boolean; retryAfterSeconds: number; unavailable?: boolean };
export type RateLimitOptions = { failClosed?: boolean; localFallback?: boolean };

/** Login e nova senha: com o contador do banco fora, segue contando na instância. */
export const LOGIN_LIMIT_OPTIONS: RateLimitOptions = { localFallback: true };
/** Ações que criam conta, mandam e-mail ou geram custo: sem contador, não executam. */
export const SENSITIVE_LIMIT_OPTIONS: RateLimitOptions = { failClosed: true };

function counterDown(options: RateLimitOptions | undefined, reason: string, bucket: string, rule: RateLimitRule): RateLimitResult {
  if (options?.failClosed) {
    console.error(`rate_limit_hit ${reason} (recusando: caminho protegido)`);
    return { allowed: false, retryAfterSeconds: 0, unavailable: true };
  }
  if (options?.localFallback) {
    console.error(`rate_limit_hit ${reason} (contando só nesta instância)`);
    return localRateLimitHit(bucket, rule);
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
  const bucket = `${scope}:${identifier}`.slice(0, 200);
  if (!isAdminConfigured()) return counterDown(options, "sem credencial de servidor", bucket, rule);
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.rpc("rate_limit_hit", {
      p_bucket: bucket,
      p_limit: rule.limit,
      p_window_seconds: rule.windowSeconds,
    });
    if (error) return counterDown(options, `falhou: ${error.message}`, bucket, rule);
    const row = (data as { is_allowed: boolean; retry_after: number }[] | null)?.[0];
    if (!row || typeof row.is_allowed !== "boolean") return counterDown(options, "sem resposta", bucket, rule);
    return { allowed: row.is_allowed, retryAfterSeconds: Number(row.retry_after) || 0 };
  } catch (e) {
    return counterDown(options, `indisponível: ${e instanceof Error ? e.message : String(e)}`, bucket, rule);
  }
}

/** Atalho: limita pelo IP de quem chamou. */
export async function checkIpRateLimit(scope: string, rule: RateLimitRule, options?: RateLimitOptions): Promise<RateLimitResult> {
  // o IP vira hash antes de ir para o balde (o contador guarda o balde em texto; ele expira em 1 dia)
  return checkRateLimit(scope, hashIdentifier(ipLimitKey(await getClientIp())), rule, options);
}

/** Mensagem para o usuário, em minutos arredondados para cima ("1 minuto", "5 minutos"). */
export function tooManyAttemptsMessage(retryAfterSeconds: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `Muitas tentativas seguidas. Aguarde ${minutes} ${minutes === 1 ? "minuto" : "minutos"} e tente novamente.`;
}

/** Contador fora do ar num caminho que falha fechado (pedido, cupom, cadastro...): nada foi gravado, pode tentar de novo. */
export function limitUnavailableMessage(): string {
  return "Não conseguimos confirmar agora. Nada foi registrado; tente novamente em instantes.";
}

/** Mensagem certa para uma recusa de limite: espera (limite estourado) ou indisponibilidade (contador fora). */
export function limitDeniedMessage(result: { retryAfterSeconds: number; unavailable?: boolean }): string {
  return result.unavailable ? limitUnavailableMessage() : tooManyAttemptsMessage(result.retryAfterSeconds);
}
