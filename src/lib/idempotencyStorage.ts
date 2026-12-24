/**
 * PEDIDO-UNICO: a chave do envio fica na aba. Quem perde a resposta, sai da tela e volta reenvia o MESMO pedido em vez
 * de criar outro. Ela é descartada quando o pedido é confirmado, ou quando o cliente já foi avisado de qual ficou
 * gravado; no totem, o reinício (resetKiosk) limpa o armazenamento da aba.
 */
import { generateIdempotencyKey } from "@/lib/checkout";

/** Só para quando o navegador bloqueia o armazenamento (modo privado). */
const memory = new Map<string, string>();

export const checkoutKeyName = (slug: string) => `menunext-checkout-idem-${slug}`;
export const scheduleKeyName = (slug: string) => `menunext-agendar-idem-${slug}`;
export const tableKeyName = (slug: string, tableCode: string) => `menunext-mesa-idem-${slug}-${tableCode.toLowerCase()}`;

export function idempotencyKeyFor(name: string): string {
  try {
    const stored = window.sessionStorage.getItem(name);
    if (stored) return stored;
    const created = generateIdempotencyKey();
    window.sessionStorage.setItem(name, created);
    return created;
  } catch {
    const kept = memory.get(name) ?? generateIdempotencyKey();
    memory.set(name, kept);
    return kept;
  }
}

export function discardIdempotencyKey(name: string): void {
  memory.delete(name);
  try {
    window.sessionStorage.removeItem(name);
  } catch {
    // sem armazenamento, já saiu da memória
  }
}

/** Há um envio desta loja sem confirmação nesta aba? */
export function hasPendingSend(slug: string): boolean {
  const names = [...memory.keys()];
  try {
    for (let i = 0; i < window.sessionStorage.length; i++) names.push(window.sessionStorage.key(i) ?? "");
  } catch {
    // sem armazenamento, só a memória
  }
  return names.some(
    (name) => name === checkoutKeyName(slug) || name === scheduleKeyName(slug) || name.startsWith(tableKeyName(slug, "")),
  );
}
