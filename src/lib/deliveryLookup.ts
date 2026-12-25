/** Consulta "Entrega no meu endereço?": os valores vêm prontos do banco; aqui só viram frases. */
import { formatCurrencyBRL } from "./store";

export type DeliveryAnswer = {
  fee: number | null;
  toAgree: boolean;
  minimum: number | null;
  /** Frete grátis a partir deste valor em produtos. */
  freeAbove: number | null;
  /** null = calculado sem sacola. */
  subtotal: number | null;
};
export type DeliveryLookupResult =
  | ({ status: "ok"; bagNote: string | null } & DeliveryAnswer)
  | { status: "out_of_area" }
  | { status: "incomplete" }
  | { status: "unavailable" }
  | { status: "error"; message: string };

export function describeDelivery({ fee, toAgree, minimum, freeAbove, subtotal }: DeliveryAnswer): { headline: string; notes: string[] } {
  const free = !toAgree && fee === 0;
  const headline =
    toAgree || fee === null ? "Entregamos neste endereço, com taxa combinada com a loja."
    : free ? "Entregamos neste endereço: entrega grátis."
    : `Entregamos neste endereço: taxa de ${formatCurrencyBRL(fee)}.`;

  const notes = [subtotal === null ? "Sua sacola está vazia: este é o valor sem considerar os itens." : `Calculado para a sua sacola de ${formatCurrencyBRL(subtotal)}.`];
  if (freeAbove !== null && !free) notes.push(`Grátis em pedidos a partir de ${formatCurrencyBRL(freeAbove)} em produtos.`);
  if (freeAbove !== null && free && subtotal !== null && subtotal >= freeAbove) {
    notes.push(`Grátis porque a sacola chega a ${formatCurrencyBRL(freeAbove)} em produtos.`);
  }
  if (minimum !== null && minimum > 0) {
    const missing = subtotal !== null && subtotal < minimum ? ` Faltam ${formatCurrencyBRL(minimum - subtotal)}.` : "";
    notes.push(`Pedido mínimo na entrega: ${formatCurrencyBRL(minimum)}.${missing}`);
  }
  return { headline, notes };
}
