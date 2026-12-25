import { callPublicRpc } from "@/lib/publicRpc";

/** A vitrine só mostra a consulta se o banco responde a ela (pendente 20261228000000) e a loja entrega. */
export async function deliveryLookupAvailable(slug: string): Promise<boolean> {
  // sem bairro a função só confere a loja e recusa o bairro vazio: nada é calculado
  const { error } = await callPublicRpc("quote_delivery", { p_slug: slug, p_neighborhood: null, p_distance_km: null });
  return error?.message.includes("invalid_neighborhood") ?? false;
}
