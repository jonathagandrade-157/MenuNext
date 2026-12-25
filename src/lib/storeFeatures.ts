/** JON-225: o que a loja pública pode oferecer. Exige a variável geral do app E o recurso ligado na loja. */
import { cartRemindersEnabled } from "@/lib/cartReminders";
import { callPublicRpc } from "@/lib/publicRpc";
import { whatsappNoticesEnabled } from "@/lib/whatsappNotices";

/** Na dúvida (erro, banco sem a migration), desligado. Com as variáveis gerais desligadas, nem consulta o banco. */
export async function getStoreOffers(slug: string): Promise<{ whatsappNotices: boolean; cartReminders: boolean }> {
  const whatsapp = whatsappNoticesEnabled();
  const cart = cartRemindersEnabled();
  if (!whatsapp && !cart) return { whatsappNotices: false, cartReminders: false };
  const { data, error } = await callPublicRpc<string[]>("get_store_features", { p_slug: slug });
  const enabled = !error && Array.isArray(data) ? data : [];
  return {
    whatsappNotices: whatsapp && enabled.includes("whatsapp_notices"),
    cartReminders: cart && enabled.includes("cart_reminders"),
  };
}
