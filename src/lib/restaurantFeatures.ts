/** JON-225: recursos do piloto por restaurante, vistos pelo administrador da plataforma. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { cartRemindersEnabled } from "@/lib/cartReminders";
import { whatsappNoticesEnabled } from "@/lib/whatsappNotices";

export const RESTAURANT_FEATURES = [
  {
    feature: "whatsapp_notices",
    label: "Avisos por WhatsApp",
    description: "Aviso de status do pedido para quem marcar no checkout.",
    variable: "WHATSAPP_NOTICES",
    generalOn: whatsappNoticesEnabled,
  },
  {
    feature: "cart_reminders",
    label: "Lembrete de carrinho",
    description: "Um lembrete para quem marcar no checkout e não concluir o pedido.",
    variable: "CART_REMINDERS",
    generalOn: cartRemindersEnabled,
  },
] as const;

export type RestaurantFeature = (typeof RESTAURANT_FEATURES)[number]["feature"];

export const isRestaurantFeature = (value: string): value is RestaurantFeature =>
  RESTAURANT_FEATURES.some((f) => f.feature === value);

export type RestaurantFeatureState = {
  feature: RestaurantFeature;
  label: string;
  description: string;
  variable: string;
  generalOn: boolean;
  enabled: boolean;
  updatedAt: string | null;
  updatedByName: string | null;
};

type Row = { feature: string; enabled: boolean; updated_at: string; updated_by_name: string };

/** Sem linha = desligado. null = não deu para ler (banco sem a migration): a tela não mostra o cartão. */
export async function getMasterRestaurantFeatures(
  supabase: SupabaseClient,
  restaurantId: string,
): Promise<RestaurantFeatureState[] | null> {
  const { data, error } = await supabase.rpc("master_restaurant_features", { p_restaurant_id: restaurantId });
  if (error || !data) return null;
  const rows = data as Row[];
  return RESTAURANT_FEATURES.map(({ generalOn, ...info }) => {
    const row = rows.find((r) => r.feature === info.feature);
    return {
      ...info,
      generalOn: generalOn(),
      enabled: row?.enabled === true,
      updatedAt: row?.updated_at ?? null,
      updatedByName: row?.updated_by_name ?? null,
    };
  });
}
