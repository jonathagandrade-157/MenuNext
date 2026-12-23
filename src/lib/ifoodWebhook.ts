/**
 * Recepção de eventos do iFood (JON-218) — só em modo simulado.
 *
 * Ainda não há credencial de integrador: os dados do pedido vêm no próprio evento (campo `order`, no formato que
 * GET /order/v1.0/orders/{id} devolveria). A busca na API real, o envio de status de volta e o polling não existem.
 * Nomes de campos e o algoritmo da assinatura (HMAC-SHA256 hex do corpo bruto com o segredo do aplicativo) precisam
 * ser confirmados na homologação.
 */
import { createHmac } from "node:crypto";
import { safeEqual } from "./safeEqual";

export const IFOOD_MAX_BODY = 64 * 1024;

type Json = Record<string, unknown>;

export type IfoodOrderPayload = {
  type: "delivery" | "pickup";
  displayId: string;
  customerName: string;
  phone: string;
  address: Json;
  paymentMethod: "ifood" | "cash" | "card" | "pix";
  changeFor: number | null;
  observation: string | null;
  discount: number;
  deliveryFee: number;
  total: number;
  items: { externalCode: string; name: string; quantity: number; unitPrice: number; total: number; observation: string | null; options: { name: string; unitPrice: number; total: number }[] }[];
};

const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const money = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : 0);

export function signIfoodBody(body: string, secret: string): string {
  return createHmac("sha256", secret).update(body, "utf8").digest("hex");
}

/** Traduz o pedido do iFood. Devolve null se não der para montar um pedido confiável. */
export function mapIfoodOrder(raw: unknown): IfoodOrderPayload | null {
  const order = obj(raw);
  const totals = obj(order.total);
  if (typeof totals.orderAmount !== "number" || !Number.isFinite(totals.orderAmount) || totals.orderAmount < 0) return null;

  const items: IfoodOrderPayload["items"] = [];
  for (const rawItem of list(order.items)) {
    const item = obj(rawItem);
    const amount = typeof item.quantity === "number" && item.quantity > 0 ? item.quantity : 0;
    if (!amount) return null;
    const unit = text(item.unit).toUpperCase();
    // Item por peso: uma linha com o peso no nome (a coluna de quantidade é inteira).
    const weighed = !Number.isInteger(amount);
    let quantity = weighed ? 1 : amount;
    let remaining = money(item.totalPrice);
    const options = list(item.options).map((o) => {
      const option = obj(o);
      const count = typeof option.quantity === "number" && option.quantity > 1 ? `${option.quantity}x ` : "";
      return { name: count + text(option.name), unitPrice: money(option.unitPrice), total: money(option.price) };
    });
    const name = weighed ? `${text(item.name)} (${String(amount).replace(".", ",")} ${unit === "KG" ? "kg" : unit.toLowerCase()})` : text(item.name);
    // O banco aceita até 99 por linha: quantidades maiores são divididas sem perder o valor.
    for (let first = true; quantity > 0; first = false) {
      const take = Math.min(quantity, 99);
      const total = take === quantity ? remaining : money((remaining * take) / quantity);
      items.push({
        externalCode: text(item.externalCode), name, quantity: take, unitPrice: money(item.unitPrice), total,
        observation: text(item.observations) || null, options: first ? options : [],
      });
      remaining = money(remaining - total);
      quantity -= take;
    }
  }
  if (!items.length) return null;

  const type = text(order.orderType).toUpperCase() === "DELIVERY" ? "delivery" : "pickup";
  const delivery = obj(order.delivery);
  const address = obj(delivery.deliveryAddress);
  const customer = obj(order.customer);
  const phone = obj(customer.phone);
  const payments = obj(order.payments);
  const offline = list(payments.methods).map(obj).find((m) => text(m.type).toUpperCase() === "OFFLINE");
  const pending = money(payments.pending);

  let paymentMethod: IfoodOrderPayload["paymentMethod"] = "ifood";
  let changeFor: number | null = null;
  const notes: string[] = [];
  if (pending > 0) {
    const method = text(offline?.method).toUpperCase();
    paymentMethod = method === "CASH" ? "cash" : method === "PIX" ? "pix" : "card";
    const change = money(obj(offline?.cash).changeFor);
    changeFor = paymentMethod === "cash" && change > 0 ? change : null;
    // Parte paga no app e parte na entrega: a comanda diz quanto cobrar.
    if (pending < money(totals.orderAmount)) notes.push(`Cobrar na entrega: R$ ${pending.toFixed(2).replace(".", ",")}.`);
  }
  const localizer = text(phone.localizer);
  if (localizer) notes.push(`Localizador do telefone: ${localizer}.`);
  if (text(order.extraInfo)) notes.push(text(order.extraInfo));

  return {
    type,
    displayId: text(order.displayId),
    customerName: text(customer.name),
    phone: text(phone.number),
    address: type === "delivery" ? {
      zip: text(address.postalCode), street: text(address.streetName), number: text(address.streetNumber),
      complement: text(address.complement), neighborhood: text(address.neighborhood), city: text(address.city),
      state: text(address.state), reference: text(address.reference),
    } : {},
    paymentMethod,
    changeFor,
    observation: notes.join(" ") || null,
    discount: money(totals.benefits),
    deliveryFee: type === "delivery" ? money(totals.deliveryFee) : 0,
    total: money(totals.orderAmount),
    items,
  };
}

export type IfoodWebhookDeps = {
  enabled: boolean;
  secret: string | null;
  apply: (args: Record<string, unknown>) => Promise<{ data: string | null; error: { message: string } | null }>;
};

export type IfoodWebhookResponse = { status: number; body: Record<string, string> };

export async function handleIfoodWebhook(raw: string, signature: string | null, deps: IfoodWebhookDeps): Promise<IfoodWebhookResponse> {
  if (!deps.enabled || !deps.secret) return { status: 503, body: { error: "not_configured" } };
  if (!safeEqual(signature?.toLowerCase(), signIfoodBody(raw, deps.secret))) return { status: 401, body: { error: "invalid_signature" } };

  let event: Json;
  try {
    event = obj(JSON.parse(raw));
  } catch {
    return { status: 400, body: { error: "invalid_body" } };
  }
  const code = text(event.code).toUpperCase();
  if (code === "KEEPALIVE") return { status: 202, body: { result: "keepalive" } };

  let order: IfoodOrderPayload | null = null;
  if (event.order !== undefined) {
    order = mapIfoodOrder(event.order);
    if (!order) return { status: 422, body: { error: "invalid_order" } };
  }
  const occurred = new Date(text(event.createdAt));
  const { data, error } = await deps.apply({
    p_event_id: text(event.id),
    p_merchant_id: text(event.merchantId),
    p_external_id: text(event.orderId),
    p_code: code,
    p_occurred_at: Number.isNaN(occurred.getTime()) ? null : occurred.toISOString(),
    p_order: order,
  });
  // Falha nossa: 500 para o iFood reenviar (o reenvio é seguro).
  if (error || !data) return { status: 500, body: { error: "unavailable" } };
  if (data === "unknown_merchant") return { status: 403, body: { error: data } };
  if (data === "invalid" || data === "needs_order") return { status: 422, body: { error: data } };
  return { status: 202, body: { result: data } };
}
