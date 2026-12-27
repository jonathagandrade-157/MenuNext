"use server";

import { checkIpRateLimit, limitDeniedMessage } from "@/lib/rateLimit";
import { CHECKOUT_LIMIT_OPTIONS, buildCouponLimits, enforceLimits } from "@/lib/checkoutGuard";
import { callPublicRpc } from "@/lib/publicRpc";
import { isValidCouponRequest } from "@/lib/checkoutInput";
import { requireInput } from "@/lib/actionInput";

export type ValidateCouponResult =
  | { status: "success"; code: string; discountType: "percent" | "fixed"; discountValue: number; discountAmount: number }
  | { status: "error"; message: string };

function friendlyCouponValidationError(message: string): string {
  const normalized = message.toLowerCase();
  if (normalized.includes("coupon_not_found")) return "Cupom não encontrado.";
  if (normalized.includes("coupon_inactive")) return "Este cupom não está mais ativo.";
  if (normalized.includes("coupon_expired")) return "Este cupom expirou.";
  if (normalized.includes("coupon_usage_limit_reached")) return "Este cupom atingiu o limite de usos.";
  if (normalized.includes("coupon_below_minimum_order")) return "Seu pedido ainda não atingiu o mínimo exigido por este cupom.";
  return "Não foi possível validar o cupom agora. Tente novamente.";
}

/**
 * Preview do cupom no checkout — sem efeito colateral (validate_coupon no
 * banco não incrementa uses_count, só create_order faz isso de verdade no
 * momento da redenção). Dá feedback imediato ("cupom aplicado: -R$X") antes
 * de finalizar o pedido; create_order revalida tudo de novo e é quem
 * decide de fato se o cupom é aplicado.
 */
export async function validateCouponAction(slug: string, code: string, subtotal: number): Promise<ValidateCouponResult> {
  requireInput([slug, "text"], [code, "text"], [subtotal, "number"]);
  if (!isValidCouponRequest(slug, code, subtotal)) return { status: "error", message: "Cupom não encontrado." };
  // Evita adivinhar códigos de cupom por tentativa e erro: 20 por minuto por IP.
  // Falha fechado: sem contador não há como frear adivinhação, então a validação é recusada.
  const limit = await checkIpRateLimit("cupom:ip", { limit: 20, windowSeconds: 60 }, CHECKOUT_LIMIT_OPTIONS);
  if (!limit.allowed) return { status: "error", message: limitDeniedMessage(limit) };

  // Limite por loja: quem tenta adivinhar códigos de várias origens também esbarra aqui.
  const storeLimit = await enforceLimits(buildCouponLimits({ slug }), CHECKOUT_LIMIT_OPTIONS);
  if (!storeLimit.allowed) return { status: "error", message: limitDeniedMessage(storeLimit) };

  const { data, error } = await callPublicRpc<
    { code: string; discount_type: "percent" | "fixed"; discount_value: string | number; discount_amount: string | number }[]
  >("validate_coupon", { p_slug: slug, p_code: code, p_subtotal: subtotal });
  if (error) return { status: "error", message: friendlyCouponValidationError(error.message) };

  const row = data?.[0];
  if (!row) return { status: "error", message: "Cupom não encontrado." };

  return {
    status: "success",
    code: row.code,
    discountType: row.discount_type,
    discountValue: Number(row.discount_value),
    discountAmount: Number(row.discount_amount),
  };
}
