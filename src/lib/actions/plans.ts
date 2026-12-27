"use server";

import { revalidatePath } from "next/cache";
import { requireMasterPage } from "@/lib/tenant";
import { isBillingConfiguredFor } from "@/lib/billingConfig";
import type { PlanActionState } from "@/lib/form-state";
import { requireInput } from "@/lib/actionInput";

const ASSINATURAS_PATH = "/master/assinaturas";

function parseOptionalDecimal(raw: string): number | null {
  const trimmed = raw.trim().replace(",", ".");
  if (!trimmed) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : NaN;
}

function friendlyPlanError(message: string): string {
  if (message.toLowerCase().includes("duplicate key")) {
    return "Já existe um plano com esse nome.";
  }
  return "Não foi possível salvar. Tente novamente.";
}

type PlanFormData = {
  name: string;
  description: string | null;
  price: number;
};

function readPlanForm(formData: FormData): { ok: true; data: PlanFormData } | { ok: false; error: string } {
  const name = String(formData.get("name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const priceRaw = String(formData.get("price") ?? "");

  if (!name || name.length > 60) {
    return { ok: false, error: "Informe um nome de plano de até 60 caracteres." };
  }

  const price = parseOptionalDecimal(priceRaw);
  if (price === null || Number.isNaN(price) || price < 0) {
    return { ok: false, error: "Informe um preço mensal válido." };
  }

  return { ok: true, data: { name, description: description || null, price } };
}

export async function createPlanAction(_prev: PlanActionState, formData: FormData): Promise<PlanActionState> {
  requireInput([formData, "form"]);
  const { supabase } = await requireMasterPage();

  const result = readPlanForm(formData);
  if (!result.ok) return { status: "error", message: result.error };

  const { error } = await supabase.from("plans").insert(result.data);
  if (error) return { status: "error", message: friendlyPlanError(error.message) };

  revalidatePath(ASSINATURAS_PATH);
  return { status: "success" };
}

export async function updatePlanAction(_prev: PlanActionState, formData: FormData): Promise<PlanActionState> {
  requireInput([formData, "form"]);
  const { supabase } = await requireMasterPage();

  const planId = String(formData.get("planId") ?? "");
  if (!planId) return { status: "error", message: "Plano inválido." };

  const result = readPlanForm(formData);
  if (!result.ok) return { status: "error", message: result.error };

  const { data: updated, error } = await supabase.from("plans").update(result.data).eq("id", planId).select("id");
  if (error) return { status: "error", message: friendlyPlanError(error.message) };
  if (!updated || updated.length === 0) return { status: "error", message: "Plano não encontrado." };

  revalidatePath(ASSINATURAS_PATH);
  return { status: "success" };
}

export async function togglePlanActiveAction(planId: string, nextActive: boolean): Promise<{ ok: boolean; error?: string }> {
  requireInput([planId, "text"], [nextActive, "flag"]);
  const { supabase } = await requireMasterPage();

  const { data, error } = await supabase.from("plans").update({ is_active: nextActive }).eq("id", planId).select("id");
  if (error) return { ok: false, error: "Não foi possível atualizar. Tente novamente." };
  if (!data || data.length === 0) return { ok: false, error: "Plano não encontrado." };

  revalidatePath(ASSINATURAS_PATH);
  return { ok: true };
}

export async function deletePlanAction(planId: string): Promise<{ ok: boolean; error?: string }> {
  requireInput([planId, "text"]);
  const { supabase } = await requireMasterPage();

  const { data, error } = await supabase.from("plans").delete().eq("id", planId).select("id");
  if (error) {
    const inUse = error.message.toLowerCase().includes("foreign key");
    return {
      ok: false,
      error: inUse
        ? "Há restaurantes assinando este plano. Desative-o em vez de excluir."
        : "Não foi possível excluir. Tente novamente.",
    };
  }
  if (!data || data.length === 0) return { ok: false, error: "Plano não encontrado." };

  revalidatePath(ASSINATURAS_PATH);
  return { ok: true };
}

export async function updateBillingSettingsAction(
  _prev: PlanActionState,
  formData: FormData
): Promise<PlanActionState> {
  requireInput([formData, "form"]);
  const { supabase } = await requireMasterPage();

  const token = String(formData.get("asaasWebhookToken") ?? "").trim();

  const { error } = await supabase.rpc("update_billing_settings", { p_asaas_webhook_token: token || null });
  if (error) {
    const invalidLength = error.message.includes("invalid_token_length");
    return {
      status: "error",
      message: invalidLength ? "O token deve ter entre 32 e 255 caracteres." : "Não foi possível salvar. Tente novamente.",
    };
  }

  revalidatePath(ASSINATURAS_PATH);
  return { status: "success" };
}

/**
 * O MASTER escolhe por qual provedor (Asaas ou Mercado Pago) as NOVAS assinaturas
 * são cobradas. Quem decide é o banco (master_set_subscription_provider só
 * executa para o Master e billing_begin_subscription impõe a escolha); aqui só
 * se recusa ativar um provedor sem credenciais, para o lojista nunca cair numa
 * cobrança que não funciona. Assinaturas já existentes mantêm o provedor de origem.
 */
export async function updateSubscriptionProviderAction(provider: string): Promise<{ ok: boolean; error?: string }> {
  requireInput([provider, "text"]);
  const { supabase } = await requireMasterPage();

  if (provider !== "asaas" && provider !== "mercadopago") {
    return { ok: false, error: "Provedor inválido." };
  }
  if (!isBillingConfiguredFor(provider)) {
    return {
      ok: false,
      error:
        provider === "mercadopago"
          ? "Configure o token da API e o segredo do webhook do Mercado Pago (variáveis de ambiente) antes de ativá-lo."
          : "Configure a chave de API do Asaas (variável de ambiente) antes de ativá-lo.",
    };
  }

  const { error } = await supabase.rpc("master_set_subscription_provider", { p_provider: provider });
  if (error) {
    return { ok: false, error: "Não foi possível alterar o provedor. Tente novamente." };
  }

  revalidatePath(ASSINATURAS_PATH);
  revalidatePath("/painel/plano");
  return { ok: true };
}
