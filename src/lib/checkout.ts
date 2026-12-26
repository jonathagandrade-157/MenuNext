/**
 * Regras puras do checkout — dados do cliente (guest), entrega/retirada e
 * pagamento — compartilhadas pelo formulário client-side (CheckoutClient) e
 * pelos testes. A garantia real é SEMPRE repetida no servidor (RPC
 * create_order, migration add_public_checkout_and_orders.sql): preço,
 * disponibilidade, min/max de adicionais e total nunca confiam no que roda
 * aqui — isto é só a camada de UX (feedback imediato antes de chamar o
 * servidor).
 */

import type { BagItem } from "@/lib/bag";

export type FieldValidation = { ok: true } | { ok: false; error: string };

export type FulfillmentType = "delivery" | "pickup" | "counter" | "dine_in";
export type PaymentMethod = "pix" | "cash" | "card";

export const FULFILLMENT_TYPE_LABELS: Record<FulfillmentType, string> = {
  delivery: "Entrega",
  pickup: "Retirada",
  counter: "Balcão",
  dine_in: "Mesa",
};

/** "tab" só existe em pedido de mesa ainda não pago: a forma é escolhida no fechamento da conta. */
export const PAYMENT_METHOD_LABELS: Record<PaymentMethod | "tab" | "ifood", string> = {
  pix: "Pix",
  cash: "Dinheiro",
  card: "Cartão na entrega/retirada",
  tab: "Na conta da mesa",
  ifood: "Pago no iFood",
};

/** Rótulos de status — reaproveitados pela tela de confirmação. A máquina de
 * estados em si vive só no banco (CHECK constraint de orders.status); este
 * mapa é apenas apresentação. */
export const ORDER_STATUS_LABELS: Record<string, string> = {
  received: "Recebido",
  confirmed: "Confirmado",
  preparing: "Em preparo",
  ready: "Pronto",
  out_for_delivery: "Saiu para entrega",
  delivered: "Entregue",
  picked_up: "Retirado",
  cancelled: "Cancelado",
};

export const CUSTOMER_NAME_MAX_LENGTH = 120;
export const CHECKOUT_OBSERVATION_MAX_LENGTH = 300;

export function validateCustomerName(rawName: string): FieldValidation {
  const name = rawName.trim();
  if (!name) return { ok: false, error: "Informe seu nome." };
  if (name.length > CUSTOMER_NAME_MAX_LENGTH) {
    return { ok: false, error: `O nome deve ter até ${CUSTOMER_NAME_MAX_LENGTH} caracteres.` };
  }
  return { ok: true };
}

/** O preenchimento automático costuma trazer "+55": tira o código do país e mantém o resto como a pessoa vê. */
export function toNationalPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 12 || digits.length > 13 || !digits.startsWith("55")) return raw;
  return raw.replace(/^\D*5\D*5[\s.-]*/, "");
}

/** Aceita telefone brasileiro com DDD (10 dígitos fixo, 11 celular), com ou sem formatação. */
export function validateCustomerPhone(rawPhone: string): FieldValidation {
  const digits = rawPhone.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 11) {
    return { ok: false, error: "Informe um telefone válido, com DDD." };
  }
  return { ok: true };
}

export type DeliveryAddressInput = {
  zip: string;
  street: string;
  number: string;
  neighborhood: string;
  city: string;
  state: string;
};

/** CEP obrigatório (Sprint 3 — é ele que dispara o preenchimento automático
 * do restante do endereço, ver src/lib/cep.ts). Continua sendo só validação
 * de UX: o servidor (create_order) valida tudo de novo. */
export function validateDeliveryAddress(address: DeliveryAddressInput): FieldValidation {
  if (address.zip.replace(/\D/g, "").length !== 8) return { ok: false, error: "Informe um CEP válido." };
  if (!address.street.trim()) return { ok: false, error: "Informe a rua." };
  if (!address.number.trim()) return { ok: false, error: "Informe o número." };
  if (!address.neighborhood.trim()) return { ok: false, error: "Informe o bairro." };
  if (!address.city.trim()) return { ok: false, error: "Informe a cidade." };
  if (!address.state.trim()) return { ok: false, error: "Informe o estado." };
  return { ok: true };
}

/** `changeFor` (troco para) é opcional — null significa "sem troco/valor exato". */
export function validateChangeFor(changeFor: number | null, total: number): FieldValidation {
  if (changeFor === null) return { ok: true };
  if (!Number.isFinite(changeFor) || changeFor < 0) {
    return { ok: false, error: "Informe um valor de troco válido." };
  }
  if (changeFor < total) {
    return { ok: false, error: "O valor para troco deve ser maior ou igual ao total do pedido." };
  }
  return { ok: true };
}

/** Pedido mínimo é opcional (null = sem exigência) — mesma checagem que o
 * servidor repete em create_order (nunca confiamos só nisto aqui: é feedback
 * imediato antes de chamar a RPC, que sempre recalcula o subtotal real). */
export function validateMinimumOrder(subtotal: number, minimumOrderValue: number | null): FieldValidation {
  if (minimumOrderValue === null) return { ok: true };
  if (subtotal < minimumOrderValue) {
    return {
      ok: false,
      error: `O pedido mínimo desta loja é ${minimumOrderValue.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}.`,
    };
  }
  return { ok: true };
}

/** Modalidades que o cliente pode escolher no checkout, entrega primeiro. */
export function fulfillmentOptions(serviceDelivery: boolean, servicePickup: boolean): ("delivery" | "pickup")[] {
  const options: ("delivery" | "pickup")[] = [];
  if (serviceDelivery) options.push("delivery");
  if (servicePickup) options.push("pickup");
  return options;
}

/** create_order só exige pedido mínimo na entrega; a tela segue a mesma regra. */
export function minimumOrderFor(fulfillment: "delivery" | "pickup", minimumOrderValue: number | null): number | null {
  return fulfillment === "delivery" ? minimumOrderValue : null;
}

export type StoreAddress = {
  address_street: string | null;
  address_number: string | null;
  address_complement: string | null;
  address_neighborhood: string | null;
  address_city: string | null;
  address_state: string | null;
  address_zip: string | null;
};

/** Endereço da loja em uma linha, para a retirada. Sem rua não há o que mostrar. */
export function formatStoreAddress(address: StoreAddress | null): string | null {
  const clean = (value: string | null) => value?.trim() || "";
  const street = clean(address?.address_street ?? null);
  if (!address || !street) return null;
  const line = [street, clean(address.address_number)].filter(Boolean).join(", ");
  const complement = clean(address.address_complement);
  const city = [clean(address.address_city), clean(address.address_state)].filter(Boolean).join("/");
  const zip = clean(address.address_zip).replace(/\D/g, "");
  return [
    complement ? `${line} - ${complement}` : line,
    clean(address.address_neighborhood),
    city,
    zip.length === 8 ? `CEP ${zip.slice(0, 5)}-${zip.slice(5)}` : "",
  ]
    .filter(Boolean)
    .join(", ");
}

export function validateCheckoutObservation(observation: string): FieldValidation {
  if (observation.length > CHECKOUT_OBSERVATION_MAX_LENGTH) {
    return { ok: false, error: `A observação deve ter até ${CHECKOUT_OBSERVATION_MAX_LENGTH} caracteres.` };
  }
  return { ok: true };
}

/** Payload de UM item que vai para a RPC create_order — só a intenção de
 * compra (id/quantidade/adicionais/observação). NUNCA inclui preço,
 * subtotal ou qualquer valor calculado: o servidor recalcula tudo a partir
 * do banco. */
export type CreateOrderItemPayload = {
  product_id: string;
  quantity: number;
  observation: string | null;
  addon_ids: string[];
  flavor_ids?: string[];
};

export function buildOrderItemsPayload(items: BagItem[]): CreateOrderItemPayload[] {
  return items.map((item) => ({
    product_id: item.productId,
    quantity: item.quantity,
    observation: item.observation || null,
    addon_ids: item.selectedAddons.map((addon) => addon.addonId),
    ...(item.flavorIds?.length ? { flavor_ids: item.flavorIds } : {}),
  }));
}

/** Chave de idempotência gerada no cliente — o servidor a usa (UNIQUE por
 * restaurante) para garantir que reenviar a mesma tentativa (duplo clique,
 * reload, retry de rede) nunca cria um segundo pedido. */
export function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Loja que ainda não configurou a taxa (vitrine: "A combinar"): a entrega não é grátis, é combinada depois.
 * `charged` é o valor no pedido; maior que zero significa que veio de uma taxa por bairro. */
export function isDeliveryFeeToAgree(storeFee: number | null, charged: number): boolean {
  return storeFee === null && charged === 0;
}
