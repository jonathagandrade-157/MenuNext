import { callPublicRpc } from "@/lib/publicRpc";
import { formatStoreAddress, type StoreAddress } from "@/lib/checkout";

/**
 * Endereço da loja para quem vai retirar. null quando a loja não oferece retirada, não cadastrou a rua ou a função
 * ainda não existe no banco (pendente 20261225000000): a tela pede para confirmar o endereço com a loja.
 */
export async function getPublicPickupAddress(slug: string): Promise<string | null> {
  const { data } = await callPublicRpc<StoreAddress[]>("get_public_pickup_address", { p_slug: slug });
  return formatStoreAddress(data?.[0] ?? null);
}
