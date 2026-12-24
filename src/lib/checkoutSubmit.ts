/**
 * TOTAL-CHECKOUT: envio do pedido da mesa e da retirada agendada com o total que a tela mostrou. O banco recusa se
 * chegar a outro valor e diz quando a chave já tinha um pedido diferente. Só para o servidor (callPublicRpc).
 */
import { isMissingFunctionError, type SubmitBlocked } from "@/lib/checkoutQuote";
import { friendlyOrderError } from "@/lib/orderErrors";
import { callPublicRpc } from "@/lib/publicRpc";

export type ConfirmedOrderResult =
  | { status: "success"; publicId: string; orderNumber: number }
  | SubmitBlocked
  | { status: "error"; message: string };

type Row = { public_id: string; order_number: number; fulfillment_type: string; total: number | string; differs: boolean };

export async function createWithExpectedTotal(input: {
  expectedTotal: number | null | undefined;
  /** Função que cria o pedido e seus argumentos (usada direto enquanto o banco não tem a confirmação). */
  create: { name: "create_table_order" | "create_scheduled_order"; args: Record<string, unknown> };
  /** Campos que só a conferência usa. */
  check: Record<string, unknown>;
  invalidMessage: string;
}): Promise<ConfirmedOrderResult> {
  const expected = typeof input.expectedTotal === "number" && Number.isFinite(input.expectedTotal) ? input.expectedTotal : null;

  if (expected !== null) {
    const { data, error } = await callPublicRpc<Row[]>("create_checkout_order", {
      p_expected_total: expected,
      p_order: { ...input.create.args, ...input.check },
    });
    if (!error || !isMissingFunctionError(error.message)) {
      if (error?.message.includes("total_changed")) return { status: "total_changed" };
      if (error) return { status: "error", message: friendlyOrderError(error.message) };
      const row = data?.[0];
      if (!row) return { status: "error", message: input.invalidMessage };
      const order = { publicId: row.public_id, orderNumber: row.order_number };
      return row.differs
        ? { status: "already_placed", ...order, fulfillmentType: row.fulfillment_type, total: Number(row.total) }
        : { status: "success", ...order };
    }
  }

  const { data, error } = await callPublicRpc<{ public_id: string; order_number: number }[]>(input.create.name, input.create.args);
  if (error) return { status: "error", message: friendlyOrderError(error.message) };
  const created = data?.[0];
  return created?.public_id
    ? { status: "success", publicId: created.public_id, orderNumber: created.order_number }
    : { status: "error", message: input.invalidMessage };
}
