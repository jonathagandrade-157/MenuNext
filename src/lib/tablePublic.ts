import { callPublicRpc } from "@/lib/publicRpc";
import { isTableCode } from "@/lib/tables";

/** Só no servidor. Código inválido, mesa desativada ou migration não aplicada: "mesa não encontrada". */
export async function getPublicTable(slug: string, code: string): Promise<{ label: string } | null> {
  if (!isTableCode(code)) return null;
  const { data } = await callPublicRpc<{ label: string }[]>("get_public_table", { p_slug: slug, p_table_code: code });
  return data?.[0] ?? null;
}

/** Só responde para a mesa que o dono marcou como totem (JON-213). */
export async function getPublicKiosk(slug: string, code: string): Promise<{ label: string } | null> {
  if (!isTableCode(code)) return null;
  const { data } = await callPublicRpc<{ label: string }[]>("get_public_kiosk", { p_slug: slug, p_table_code: code });
  return data?.[0] ?? null;
}
