/**
 * Pagamento online por cartão (JON-214) — BASE DESLIGADA, sem provedor real. O cliente pagaria na página do provedor,
 * na conta da própria loja; número de cartão nunca passa pelo MenuNext. Desenho em docs/operacao/cartao-online.md.
 */
export const PAYMENT_STATUSES = ["pending", "declined", "expired", "paid", "refunded"] as const;
export type OnlinePaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const ONLINE_PAYMENT_LABELS: Record<OnlinePaymentStatus, string> = {
  pending: "Cartão online: aguardando",
  declined: "Cartão online: recusado",
  expired: "Cartão online: expirado",
  paid: "Cartão online: pago",
  refunded: "Cartão online: estornado",
};

export const onlinePaymentLabel = (status: string | null | undefined): string | null =>
  status && (PAYMENT_STATUSES as readonly string[]).includes(status) ? ONLINE_PAYMENT_LABELS[status as OnlinePaymentStatus] : null;

/** O que o provedor responde quando o servidor pergunta pelo pagamento. */
export type ProviderPayment = { ref: string; restaurantId: string; status: OnlinePaymentStatus; amount: number };

export interface PaymentProvider {
  readonly name: string;
  /** Página de pagamento hospedada pelo provedor, na conta da loja. */
  createCheckout(input: { restaurantId: string; amount: number }): Promise<{ ref: string; url: string }>;
  /** Confere a assinatura do aviso; null = falso ou ilegível. O corpo do aviso NÃO é fonte de estado. */
  readNotification(rawBody: string, signature: string | null): { eventId: string; ref: string } | null;
  getPayment(ref: string): Promise<ProviderPayment | null>;
}

export type ApplyEvent = (event: ProviderPayment & { provider: string; eventId: string }) => Promise<string>;

export type NotificationResult = { status: number; outcome: string };

/**
 * Aviso do provedor: confere a assinatura, pergunta o estado ao provedor e só então grava (apply_payment_event, que
 * confere loja e valor e ignora repetição). Falha de consulta ou gravação responde 500 para o provedor reenviar.
 */
export async function handlePaymentNotification(
  provider: PaymentProvider,
  apply: ApplyEvent,
  rawBody: string,
  signature: string | null
): Promise<NotificationResult> {
  const notification = provider.readNotification(rawBody, signature);
  if (!notification) return { status: 401, outcome: "invalid_signature" };
  try {
    const payment = await provider.getPayment(notification.ref);
    if (!payment) return { status: 200, outcome: "unknown" };
    const outcome = await apply({ ...payment, provider: provider.name, eventId: notification.eventId });
    // "unknown": o pagamento ainda não foi gravado aqui; pede reenvio.
    return { status: outcome === "unknown" ? 500 : 200, outcome };
  } catch {
    return { status: 500, outcome: "error" };
  }
}
