/**
 * Situação de horário mostrada ao lojista (painel, Configurações e tela final do cadastro), pela mesma conta da
 * vitrine. Só no servidor: a consulta de agendamento usa a chave de servidor.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { getScheduleSlots } from "@/lib/schedulePublic";
import { computeStoreOpenState, getPublicBusinessHours } from "@/lib/store";

export type PanelHours = {
  /** Fora do horário cadastrado (inclui não ter horário nenhum). */
  outsideHours: boolean;
  /** Fora do horário, mas a vitrine oferece agendar. */
  canSchedule: boolean;
};

/** Nunca lança: é um selo, e não pode derrubar pedidos nem cozinha. Na falha, vale só a situação da loja. */
export async function getPanelHours(supabase: SupabaseClient, restaurant: { id: string; slug: string }): Promise<PanelHours> {
  try {
    const hours = await getPublicBusinessHours(supabase, restaurant.id);
    if (computeStoreOpenState("active", hours).status !== "closed_hours") return { outsideHours: false, canSchedule: false };
    return { outsideHours: true, canSchedule: (await getScheduleSlots(restaurant.slug)).length > 0 };
  } catch (error) {
    console.error("[painel] não foi possível ler o horário da loja", (error as { message?: string })?.message ?? "");
    return { outsideHours: false, canSchedule: false };
  }
}
