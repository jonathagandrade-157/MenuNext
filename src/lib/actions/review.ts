"use server";

import { CHECKOUT_LIMIT_OPTIONS } from "@/lib/checkoutGuard";
import { callPublicRpc } from "@/lib/publicRpc";
import { checkIpRateLimit, limitDeniedMessage } from "@/lib/rateLimit";
import { REVIEW_COMMENT_MAX, cleanComment, friendlyReviewError, isValidRating } from "@/lib/reviews";
import { requireInput } from "@/lib/actionInput";

export type SubmitReviewResult = { ok: true } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Avaliação sem login: vale quem tem o link do pedido; o banco garante concluído, da loja e uma única vez. */
export async function submitReviewAction(slug: string, publicId: string, rating: number, comment: string): Promise<SubmitReviewResult> {
  requireInput([slug, "text"], [publicId, "text"], [rating, "number"], [comment, "text"]);
  const invalid = { ok: false as const, error: friendlyReviewError("") };
  if (typeof slug !== "string" || slug.length === 0 || slug.length > 80 || !UUID.test(String(publicId))) return invalid;
  if (!isValidRating(rating) || typeof comment !== "string" || comment.length > REVIEW_COMMENT_MAX * 2) return invalid;
  const text = cleanComment(comment);
  if (text.length > REVIEW_COMMENT_MAX) return { ok: false, error: `O comentário pode ter até ${REVIEW_COMMENT_MAX} caracteres.` };

  const limit = await checkIpRateLimit("avaliacao:ip", { limit: 10, windowSeconds: 600 }, CHECKOUT_LIMIT_OPTIONS);
  if (!limit.allowed) return { ok: false, error: limitDeniedMessage(limit) };

  const { error } = await callPublicRpc("submit_order_review", { p_slug: slug, p_public_id: publicId, p_rating: rating, p_comment: text || null });
  return error ? { ok: false, error: friendlyReviewError(error.message) } : { ok: true };
}
