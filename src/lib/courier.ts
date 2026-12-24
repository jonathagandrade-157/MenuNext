/** Entregador por link temporário (JON-209): regras puras. */
export const COURIER_NAME_MAX = 40;

export type CourierDelivery = {
  orderId: string;
  orderNumber: number;
  status: string;
  customerName: string;
  customerPhone: string;
  address: string;
  reference: string | null;
  paymentMethod: string;
  changeFor: number | null;
  total: number;
  observation: string | null;
};

export const isUuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export function courierAddress(a: {
  street: string | null;
  number: string | null;
  complement: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
}): string {
  return [[a.street, a.number].filter(Boolean).join(", "), a.complement, a.neighborhood, [a.city, a.state].filter(Boolean).join("/")]
    .filter(Boolean)
    .join(" - ");
}

/** Endereço universal de mapas: abre o aplicativo do aparelho, sem chave nem cobrança. */
export const mapsLink = (address: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

/** O entregador só faz estas duas etapas. */
export function courierNextAction(status: string): string | null {
  if (status === "ready") return "Saí para entrega";
  return status === "out_for_delivery" ? "Marcar como entregue" : null;
}

export const courierPath = (token: string) => `/entregas/${token}`;

export function friendlyCourierError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("status_conflict")) return "O pedido mudou. A tela foi atualizada; confira e toque de novo.";
  if (m.includes("courier_link_closed")) return "Este link não vale mais para este pedido. Peça um novo à loja.";
  if (m.includes("courier_not_allowed")) return "Só pedidos de entrega em aberto recebem entregador.";
  if (m.includes("not_authorized") || m.includes("not_authenticated")) return "Você não pode alterar este pedido.";
  return "Não foi possível concluir. Tente novamente.";
}
