"use client";

import type { CheckoutQuoteResult, SubmitBlocked } from "@/lib/checkoutQuote";
import { formatCurrencyBRL } from "@/lib/store";

const DESTINATION: Record<string, string> = { delivery: "para entrega", pickup: "para retirada", dine_in: "na mesa" };

/** O total mudou antes do envio, ou a cotação falhou: aparece na barra, acima do botão. */
export function TotalNotices({
  changedFrom,
  total,
  result,
  onRetry,
}: {
  changedFrom: number | null;
  /** null enquanto o novo valor é calculado. */
  total: number | null;
  result: CheckoutQuoteResult | null;
  onRetry: () => void;
}) {
  return (
    <>
      {changedFrom !== null && (
        <p role="alert" className="text-center text-body-sm font-semibold text-graphite">
          {total === null
            ? "O total mudou. Calculando o novo valor..."
            : `O total mudou de ${formatCurrencyBRL(changedFrom)} para ${formatCurrencyBRL(total)}. Confira e toque em Confirmar pedido.`}
        </p>
      )}
      {result?.status === "error" && (
        <p className="text-center text-xs font-semibold text-red">
          {result.message}{" "}
          <button type="button" onClick={onRetry} className="min-h-11 underline">
            Tentar de novo
          </button>
        </p>
      )}
    </>
  );
}

/** A chave deste envio já tinha outro pedido gravado: mostra o que ficou, sem dizer que o envio de agora valeu. */
export function AlreadyPlacedNotice({
  placed,
  contact = "fale com a loja",
  whatsapp = null,
  destination,
  actionLabel,
  onAction,
}: {
  placed: Extract<SubmitBlocked, { status: "already_placed" }>;
  contact?: string;
  whatsapp?: string | null;
  /** Para onde o pedido vai, quando a modalidade gravada não diz (totem). */
  destination?: string;
  actionLabel: string;
  onAction: () => void;
}) {
  return (
    <>
      <p role="alert" className="text-center text-body-sm font-semibold text-graphite">
        {`O pedido #${placed.orderNumber} já foi registrado ${destination ?? DESTINATION[placed.fulfillmentType] ?? "na loja"} no seu envio anterior, no total de ${formatCurrencyBRL(placed.total)}. O envio de agora não mudou esse pedido nem criou outro. Para alterar, ${contact}.`}
      </p>
      {whatsapp && (
        <a
          href={`https://wa.me/55${whatsapp}`}
          target="_blank"
          rel="noopener noreferrer"
          className="flex min-h-11 items-center justify-center text-body-sm font-semibold text-primary underline"
        >
          Falar com a loja no WhatsApp
        </a>
      )}
      <button
        type="button"
        onClick={onAction}
        className="flex h-12 w-full items-center justify-center rounded-xl bg-primary px-4 text-sm font-bold text-white md:ml-auto md:w-96"
      >
        {actionLabel}
      </button>
    </>
  );
}
