/**
 * TOTAL-CHECKOUT: a cotação que a tela mostra vem inteira do banco (quote_checkout), com a mesma regra de taxa,
 * mínimo e frete grátis do create_order. Aqui só há os tipos e a leitura da linha — nenhuma regra de preço.
 */
import type { CreateOrderItemPayload } from "@/lib/checkout";

export type CheckoutQuote = {
  subtotal: number;
  /** Na mesma ordem dos itens enviados, com os preços de agora. */
  itemSubtotals: number[];
  discountAmount: number;
  promotionName: string | null;
  loyaltyDiscount: number;
  /** null = falta o bairro para saber a taxa. Retirada é 0. */
  deliveryFee: number | null;
  total: number;
  minimumOrderValue: number | null;
  feeToAgree: boolean;
  distanceKm: number | null;
};

export type CheckoutQuoteRequest = {
  slug: string;
  fulfillmentType: "delivery" | "pickup" | "dine_in";
  items: CreateOrderItemPayload[];
  delivery: { zip: string; street: string; number: string; neighborhood: string; city: string; state: string } | null;
  couponCode: string | null;
  loyalty: { token: string; redeem: boolean } | null;
};

/** O envio não criou nada de novo: a tela precisa de uma decisão do cliente. */
export type SubmitBlocked =
  /** O total mudou desde que a tela foi montada: nada foi criado, o cliente confirma o novo. */
  | { status: "total_changed" }
  /** A chave deste envio já tinha um pedido diferente do enviado agora (resposta anterior perdida). */
  | { status: "already_placed"; publicId: string; orderNumber: number; fulfillmentType: string; total: number };

export type CheckoutQuoteResult =
  | { status: "ok"; quote: CheckoutQuote }
  /** Falta endereço para calcular. */
  | { status: "pending" }
  /** Banco ainda sem a função de cotação: a tela avisa que a taxa será confirmada. */
  | { status: "unavailable" }
  | { status: "error"; message: string };

export type CheckoutQuoteRow = {
  subtotal: number | string;
  item_subtotals: (number | string)[];
  discount_amount: number | string;
  promotion_name: string | null;
  loyalty_discount: number | string;
  delivery_fee: number | string | null;
  total: number | string;
  minimum_order_value: number | string | null;
  fee_to_agree: boolean;
};

const optional = (value: number | string | null) => (value === null ? null : Number(value));

export function parseQuoteRow(row: CheckoutQuoteRow, distanceKm: number | null): CheckoutQuote {
  return {
    subtotal: Number(row.subtotal),
    itemSubtotals: row.item_subtotals.map(Number),
    discountAmount: Number(row.discount_amount),
    promotionName: row.promotion_name,
    loyaltyDiscount: Number(row.loyalty_discount),
    deliveryFee: optional(row.delivery_fee),
    total: Number(row.total),
    minimumOrderValue: optional(row.minimum_order_value),
    feeToAgree: row.fee_to_agree,
    distanceKm,
  };
}

/** A função ainda não existe no banco (migration pendente não aplicada). */
export function isMissingFunctionError(message: string): boolean {
  return message.toLowerCase().includes("could not find the function");
}
