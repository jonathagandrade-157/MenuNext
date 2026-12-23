/** Mesas (JON-205): regras puras compartilhadas entre a loja e o painel. */
import type { OrderStatus } from "./orders";

export const TABLE_LABEL_MAX_LENGTH = 30;
/** Quanto tempo o celular "lembra" a mesa lida no QR antes de voltar ao pedido normal. */
export const TABLE_CONTEXT_TTL_MS = 4 * 60 * 60 * 1000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isTableCode(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

export function buildTableUrl(origin: string, slug: string, code: string): string {
  return `${origin.replace(/\/+$/, "")}/loja/${slug}/mesa/${code}`;
}

/** `kiosk`: o aparelho é o totem da loja (JON-213) — não expira como o celular de um cliente. */
export type TableContext = { code: string; label: string; at: number; kiosk?: boolean };

export function parseTableContext(raw: string | null, now: number = Date.now()): TableContext | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<TableContext>;
    if (!isTableCode(value.code) || typeof value.label !== "string" || typeof value.at !== "number") return null;
    const kiosk = value.kiosk === true;
    if (!kiosk && (value.at > now || now - value.at > TABLE_CONTEXT_TTL_MS)) return null;
    return { code: value.code, label: value.label, at: value.at, ...(kiosk ? { kiosk } : {}) };
  } catch {
    return null;
  }
}

export type BillOrder = { id: string; order_number: number; status: OrderStatus; total: number };

export type BillSummary = {
  /** Soma dos pedidos não cancelados (o que será cobrado). */
  total: number;
  /** Pedidos ainda na cozinha: enquanto houver, a conta não fecha. */
  openOrders: number;
};

export function summarizeBill(orders: BillOrder[]): BillSummary {
  const charged = orders.filter((o) => o.status !== "cancelled");
  return {
    total: Math.round(charged.reduce((sum, o) => sum + Number(o.total), 0) * 100) / 100,
    openOrders: charged.filter((o) => o.status !== "ready" && o.status !== "picked_up").length,
  };
}

export function friendlyTableError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("table_label_taken")) return "Já existe uma mesa com esse nome.";
  if (m.includes("invalid_table_label")) return "Dê um nome de 1 a 30 caracteres para a mesa.";
  if (m.includes("table_limit")) return "Limite de 100 mesas atingido.";
  if (m.includes("cash_not_open")) return "Abra o caixa na Frente de Caixa antes de fechar a conta.";
  if (m.includes("bill_has_open_orders")) return "Há pedido desta mesa ainda na cozinha. Marque como pronto ou cancele antes de fechar.";
  if (m.includes("bill_already_closed")) return "Esta conta já foi fechada.";
  if (m.includes("bill_not_found")) return "Conta não encontrada.";
  if (m.includes("invalid_payment_method")) return "Escolha a forma de pagamento.";
  if (m.includes("not_authorized") || m.includes("not_authenticated")) return "Você não tem permissão para isso.";
  return "Não foi possível concluir. Tente novamente.";
}
