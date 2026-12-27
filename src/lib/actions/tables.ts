"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getMyRestaurant, requireOwnerAction } from "@/lib/tenant";
import { friendlyTableError } from "@/lib/tables";
import { requireInput } from "@/lib/actionInput";

export type TableActionResult = { ok: true } | { ok: false; error: string };

function done(error: { message: string } | null): TableActionResult {
  if (error) return { ok: false, error: friendlyTableError(error.message) };
  revalidatePath("/painel/mesas");
  return { ok: true };
}

export async function createTableAction(label: string): Promise<TableActionResult> {
  requireInput([label, "text"]);
  const { supabase } = await requireOwnerAction();
  const { error } = await supabase.rpc("table_create", { p_label: String(label ?? "") });
  return done(error);
}

export async function setTableActiveAction(tableId: string, active: boolean): Promise<TableActionResult> {
  requireInput([tableId, "text"], [active, "flag"]);
  const { supabase } = await requireOwnerAction();
  const { error } = await supabase.rpc("table_set_active", { p_table_id: tableId, p_active: active === true });
  return done(error);
}

/** Marca ou desmarca o ponto como totem de autoatendimento (JON-213). */
export async function setTableKioskAction(tableId: string, enabled: boolean): Promise<TableActionResult> {
  requireInput([tableId, "text"], [enabled, "flag"]);
  const { supabase } = await requireOwnerAction();
  const { error } = await supabase.rpc("table_set_kiosk", { p_table_id: tableId, p_enabled: enabled === true });
  return done(error);
}

/** Gera outro código: os QRs impressos antes deixam de valer. */
export async function newTableCodeAction(tableId: string): Promise<TableActionResult> {
  requireInput([tableId, "text"]);
  const { supabase } = await requireOwnerAction();
  const { error } = await supabase.rpc("table_new_code", { p_table_id: tableId });
  return done(error);
}

/** Fechar a conta é operação do turno: STAFF usa (table_bill_close exige membro da loja da conta). */
export async function closeTableBillAction(billId: string, paymentMethod: "pix" | "cash" | "card" | null): Promise<TableActionResult> {
  requireInput([billId, "text"], [paymentMethod, "text?"]);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/cadastro");
  if (!(await getMyRestaurant(supabase))) redirect("/onboarding/passo-1");
  const { error } = await supabase.rpc("table_bill_close", { p_bill_id: billId, p_payment_method: paymentMethod });
  return done(error);
}
