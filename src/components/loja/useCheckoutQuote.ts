"use client";

import { useEffect, useState } from "react";
import { getCheckoutQuoteAction } from "@/lib/actions/checkoutQuote";
import type { CheckoutQuoteRequest, CheckoutQuoteResult } from "@/lib/checkoutQuote";
import { isOutOfAreaMessage } from "@/lib/funnel";
import { trackFunnel } from "@/lib/funnelClient";

/**
 * TOTAL-CHECKOUT: o total das telas de envio (checkout, mesa, agendamento e balcão). Cota no servidor a cada mudança do
 * pedido e guarda o total antigo quando o envio é recusado por `total_changed`, para o cliente confirmar o novo.
 */
export function useCheckoutQuote<T extends object = CheckoutQuoteRequest>(
  request: T | null,
  /** Uma função de módulo (estável): o balcão cota pela própria ação, autenticada. */
  fetcher: (request: T) => Promise<CheckoutQuoteResult> = getCheckoutQuoteAction as unknown as (request: T) => Promise<CheckoutQuoteResult>,
) {
  const [refresh, setRefresh] = useState(0);
  const requestKey = JSON.stringify(request);
  const quoteKey = request ? `[${refresh},${requestKey}]` : null;
  const [quoted, setQuoted] = useState<{ key: string; result: CheckoutQuoteResult } | null>(null);
  const [changed, setChanged] = useState<{ from: number; request: string } | null>(null);
  /** null = ainda calculando para o que está na tela. */
  const result = quoted && quoted.key === quoteKey ? quoted.result : null;

  useEffect(() => {
    if (!quoteKey) return;
    let cancelled = false;
    const timeoutId = setTimeout(async () => {
      const [, pending] = JSON.parse(quoteKey) as [number, T];
      const next = await fetcher(pending).catch(
        (): CheckoutQuoteResult => ({ status: "error", message: "Não foi possível calcular o total. Confira sua conexão." }),
      );
      if (cancelled) return;
      setQuoted({ key: quoteKey, result: next });
      if (next.status === "error" && "slug" in pending && isOutOfAreaMessage(next.message)) trackFunnel(String(pending.slug), "out_of_area");
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
  }, [quoteKey, fetcher]);

  return {
    result,
    quote: result?.status === "ok" ? result.quote : null,
    totalChangedFrom: changed?.request === requestKey ? changed.from : null,
    retry: () => setRefresh((n) => n + 1),
    markTotalChanged: (from: number) => {
      setChanged({ from, request: requestKey });
      setRefresh((n) => n + 1);
    },
  };
}
