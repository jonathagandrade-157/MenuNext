"use server";

import { revalidatePath } from "next/cache";
import { requireMasterPage } from "@/lib/tenant";
import type { PlatformSettingsActionState, RestaurantFeatureActionState, TrialExtensionActionState } from "@/lib/form-state";
import { isRestaurantFeature } from "@/lib/restaurantFeatures";
import { parseExtensionDays } from "@/lib/trialExtension";
import { requireInput } from "@/lib/actionInput";

export type { PlatformSettingsActionState, RestaurantFeatureActionState, TrialExtensionActionState };

const CONFIGURACOES_PATH = "/master/configuracoes";

function friendlyPlatformSettingsError(message: string): string {
  const normalized = message.toLowerCase();
  if (normalized.includes("invalid_email")) return "Informe um e-mail válido (ou deixe em branco).";
  if (normalized.includes("not_authorized")) return "Você não tem permissão para alterar essas configurações.";
  return "Não foi possível salvar. Tente novamente.";
}

/** Contato de suporte exibido em /painel/ajuda (JON-9/master) — via RPC
 * update_platform_settings, restrita a is_platform_admin() no próprio banco. */
export async function updatePlatformSettingsAction(
  _prev: PlatformSettingsActionState,
  formData: FormData
): Promise<PlatformSettingsActionState> {
  requireInput([formData, "form"]);
  const { supabase } = await requireMasterPage();

  const supportEmail = String(formData.get("supportEmail") ?? "").trim();
  const supportWhatsapp = String(formData.get("supportWhatsapp") ?? "").trim();

  const { error } = await supabase.rpc("update_platform_settings", {
    p_support_email: supportEmail || null,
    p_support_whatsapp: supportWhatsapp || null,
  });

  if (error) return { status: "error", message: friendlyPlatformSettingsError(error.message) };

  revalidatePath(CONFIGURACOES_PATH);
  revalidatePath("/painel/ajuda");
  return { status: "success" };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function friendlyTrialExtensionError(message: string): string {
  const normalized = message.toLowerCase();
  if (normalized.includes("not_authorized")) return "Você não tem permissão para prorrogar o teste.";
  if (normalized.includes("has_plan")) return "Esta loja já tem plano; a cortesia vale só para quem está sem plano.";
  if (normalized.includes("no_owner")) return "Esta loja não tem um responsável (OWNER) para receber o prazo.";
  if (normalized.includes("restaurant_not_found")) return "Restaurante não encontrado.";
  if (normalized.includes("invalid_days")) return "Escolha um prazo válido.";
  return "Não foi possível prorrogar o teste. Tente novamente.";
}

/** Cortesia de trial: o master prorroga o teste gratuito de uma loja sem plano.
 * A regra (e o registro de quem concedeu) vive na RPC master_extend_trial. */
export async function extendTrialAction(
  _prev: TrialExtensionActionState,
  formData: FormData
): Promise<TrialExtensionActionState> {
  requireInput([formData, "form"]);
  const { supabase } = await requireMasterPage();

  const restaurantId = String(formData.get("restaurantId") ?? "");
  const days = parseExtensionDays(formData.get("days"));
  if (!UUID_PATTERN.test(restaurantId)) return { status: "error", message: "Restaurante inválido." };
  if (days === null) return { status: "error", message: "Escolha um prazo válido." };

  const { error } = await supabase.rpc("master_extend_trial", { p_restaurant_id: restaurantId, p_days: days });
  if (error) return { status: "error", message: friendlyTrialExtensionError(error.message) };

  revalidatePath(`/master/restaurantes/${restaurantId}`);
  revalidatePath("/master/restaurantes");
  return { status: "success" };
}

/** JON-225: liga ou desliga um recurso do piloto em uma loja. Permissão e auditoria vivem na função do banco. */
export async function setRestaurantFeatureAction(
  _prev: RestaurantFeatureActionState,
  formData: FormData
): Promise<RestaurantFeatureActionState> {
  requireInput([formData, "form"]);
  const { supabase } = await requireMasterPage();

  const restaurantId = String(formData.get("restaurantId") ?? "");
  const feature = String(formData.get("feature") ?? "");
  const enabled = String(formData.get("enabled") ?? "");
  if (!UUID_PATTERN.test(restaurantId)) return { status: "error", message: "Restaurante inválido." };
  if (!isRestaurantFeature(feature) || (enabled !== "0" && enabled !== "1")) return { status: "error", message: "Recurso inválido." };

  const { error } = await supabase.rpc("master_set_restaurant_feature", {
    p_restaurant_id: restaurantId,
    p_feature: feature,
    p_enabled: enabled === "1",
  });
  if (error) {
    return {
      status: "error",
      message: error.message.includes("not_authorized")
        ? "Você não tem permissão para alterar os recursos."
        : "Não foi possível alterar o recurso. Tente novamente.",
    };
  }

  revalidatePath(`/master/restaurantes/${restaurantId}`);
  return { status: "success" };
}
