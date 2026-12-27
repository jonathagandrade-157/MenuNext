"use server";

import { revalidatePath } from "next/cache";
import { requireOwnerAction } from "@/lib/tenant";
import { isMissingRpc } from "@/lib/cash";
import { MENU_IMPORT_MAX_BYTES, readMenuBytes, type MenuImportState } from "@/lib/menuImport";
import { requireInput } from "@/lib/actionInput";

/**
 * Prévia e gravação do cardápio por planilha. O arquivo é relido e revalidado aqui nas duas vezes; a loja é a do
 * usuário logado (nada vindo do navegador escolhe a loja) e import_menu confere de novo que é o dono.
 */
export async function importMenuAction(_prev: MenuImportState, formData: FormData): Promise<MenuImportState> {
  requireInput([formData, "form"]);
  const { supabase, restaurant } = await requireOwnerAction();

  const file = formData.get("file");
  if (!(file instanceof File)) return { status: "error", message: "Escolha o arquivo CSV." };
  if (file.size > MENU_IMPORT_MAX_BYTES) {
    return { status: "error", message: `O arquivo passa de ${MENU_IMPORT_MAX_BYTES / 1024} KB. Divida em arquivos menores.` };
  }
  const menu = readMenuBytes(new Uint8Array(await file.arrayBuffer()));
  if (!menu.ok) return { status: "error", message: menu.error };

  const confirm = formData.get("intent") === "confirm";
  const { data, error } = await supabase.rpc("import_menu", {
    p_restaurant_id: restaurant.id,
    p_products: menu.products,
    p_dry_run: !confirm,
  });
  if (error) {
    if (isMissingRpc(error)) {
      return { status: "error", message: "A importação por planilha ainda não está disponível. Cadastre os produtos um a um por enquanto." };
    }
    return {
      status: "error",
      message: confirm
        ? "Não foi possível concluir. A importação grava tudo ou nada: envie o mesmo arquivo de novo para conferir (o que já entrou não duplica)."
        : "Não foi possível conferir o arquivo. Tente novamente.",
    };
  }
  if (confirm) revalidatePath("/painel/produtos");
  return { status: confirm ? "done" : "preview", result: data, errors: menu.errors, leftOut: menu.leftOut };
}
