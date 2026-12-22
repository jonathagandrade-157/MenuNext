import { callPublicRpc } from "@/lib/publicRpc";

/** Só no servidor. null: não dá para avaliar (não concluído, cancelado ou migration não aplicada). */
export async function getReviewState(slug: string, publicId: string): Promise<"open" | "done" | null> {
  const { data } = await callPublicRpc<string | null>("get_public_review_state", { p_slug: slug, p_public_id: publicId });
  return data === "open" || data === "done" ? data : null;
}
