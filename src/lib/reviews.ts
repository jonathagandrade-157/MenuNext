/** Avaliação do pedido (JON-208): regras puras. */
export const REVIEW_COMMENT_MAX = 500;

export type Review = { orderNumber: number; rating: number; comment: string | null; createdAt: string };

export const isValidRating = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5;

/** Tira caracteres de controle (menos quebra de linha) e espaços das pontas; o texto é exibido sempre como texto. */
export function cleanComment(value: string): string {
  return value.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, "").trim();
}

export function averageRating(reviews: { rating: number }[]): number | null {
  if (reviews.length === 0) return null;
  return Math.round((reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length) * 10) / 10;
}

export function friendlyReviewError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("already_reviewed")) return "Este pedido já foi avaliado. Obrigado!";
  if (m.includes("order_not_completed")) return "A avaliação abre quando o pedido for concluído.";
  return "Não foi possível enviar a avaliação. Tente novamente.";
}
