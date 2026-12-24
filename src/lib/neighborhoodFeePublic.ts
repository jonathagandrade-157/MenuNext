import { callPublicRpc } from "@/lib/publicRpc";

/** Há bairro ativo com taxa própria? false também quando a função ainda não existe no banco (pendente 20261226000000). */
export async function hasNeighborhoodDeliveryFee(slug: string): Promise<boolean> {
  const { data } = await callPublicRpc<boolean>("has_neighborhood_delivery_fee", { p_slug: slug });
  return data === true;
}
