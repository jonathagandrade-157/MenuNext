import { createAdminClient, isAdminConfigured } from "@/lib/supabase/admin";

/**
 * Chamada das funções do banco que o checkout público e o cadastro usam e que NÃO são mais executáveis pela
 * chave pública do Supabase (migration 20261027020000): só o servidor do app (service_role) as chama, depois de
 * aplicar os limites de tentativas. Assim o limite não tem como ser contornado chamando a API direto.
 *
 * Só importe daqui em Server Actions e rotas de servidor. Falha FECHADO: sem a chave de servidor, nada é feito.
 */
export type PublicRpcName = "create_order" | "validate_coupon" | "preview_promotion" | "is_document_eligible" | "get_public_delivery_delay" | "get_public_order_promise" | "get_public_order_repeat" | "save_cart_reminder" | "forget_cart_reminder" | "claim_cart_reminders" | "optout_cart_reminder" | "set_whatsapp_opt_in" | "claim_whatsapp_notices" | "finish_whatsapp_notice" | "create_table_order" | "get_public_table" | "get_public_kiosk" | "record_funnel_event" | "get_courier_deliveries" | "courier_advance" | "submit_order_review" | "get_public_review_state" | "create_loyalty_order" | "get_public_loyalty" | "get_public_order_loyalty" | "create_scheduled_order" | "get_public_schedule_slots" | "get_public_order_schedule" | "apply_ifood_event" | "get_public_pickup_address" | "quote_checkout" | "create_checkout_order" | "has_neighborhood_delivery_fee" | "quote_delivery" | "get_store_features" | "set_document_for_user";

export type PublicRpcResult<T> = { data: T | null; error: { message: string } | null };

export const CHECKOUT_UNAVAILABLE = "checkout_unavailable";

export async function callPublicRpc<T>(fn: PublicRpcName, args: Record<string, unknown>): Promise<PublicRpcResult<T>> {
  if (!isAdminConfigured()) return { data: null, error: { message: CHECKOUT_UNAVAILABLE } };
  try {
    const { data, error } = await createAdminClient().rpc(fn, args);
    return { data: (data as T | null) ?? null, error: error ? { message: error.message } : null };
  } catch {
    return { data: null, error: { message: CHECKOUT_UNAVAILABLE } };
  }
}
