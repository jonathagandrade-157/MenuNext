"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { trackFunnel } from "@/lib/funnelClient";
import { ArrowLeft } from "lucide-react";
import { TurnstileWidget } from "@/components/security/TurnstileWidget";
import { useBag } from "@/contexts/BagContext";
import { previewPromotionAction, type PromotionPreview } from "@/lib/actions/promotionPreview";
import { submitTableOrderAction } from "@/lib/actions/tableOrder";
import { buildOrderItemsPayload, validateCheckoutObservation } from "@/lib/checkout";
import { formatCurrencyBRL } from "@/lib/store";
import type { TableContext } from "@/lib/tables";
import { BagAvailabilityNotice } from "./BagAvailabilityNotice";
import { KIOSK_DONE_MS, resetKiosk } from "./kioskSession";
import { useBagAvailability } from "./useBagAvailability";
import { useCheckoutQuote } from "./useCheckoutQuote";
import { discardIdempotencyKey, idempotencyKeyFor, tableKeyName } from "@/lib/idempotencyStorage";
import { AlreadyPlacedNotice, TotalNotices } from "./TotalNotices";
import type { SubmitBlocked } from "@/lib/checkoutQuote";

const FIELD =
  "w-full rounded-xl border border-border bg-surface-card min-h-11 px-3 py-2.5 text-body-md text-graphite placeholder:text-slate-400 focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15";
const CARD = "space-y-3 rounded-2xl border border-border bg-surface-card p-4 shadow-card";

export function TableCheckoutClient({ slug, table, storeWhatsapp }: { slug: string; table: TableContext; storeWhatsapp?: string | null }) {
  const router = useRouter();
  const { items, hydrated, totalPrice, clearBag } = useBag();
  const { problems, refresh } = useBagAvailability(slug, items);
  const [name, setName] = useState("");
  const [observation, setObservation] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const kiosk = table.kiosk === true;
  const [doneNumber, setDoneNumber] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [promotion, setPromotion] = useState<PromotionPreview>(null);
  // PEDIDO-UNICO: a chave é da mesa e fica na aba; sair da tela e voltar reenvia o mesmo pedido.
  const keyName = tableKeyName(slug, table.code);
  const captchaOn = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaAttempt, setCaptchaAttempt] = useState(0);

  useEffect(() => {
    if (hydrated && items.length === 0 && !sent) router.replace(`/loja/${slug}/sacola`);
  }, [hydrated, items.length, sent, router, slug]);

  useEffect(() => {
    let cancelled = false;
    void previewPromotionAction(slug, totalPrice).then((result) => {
      if (!cancelled) setPromotion(result);
    });
    return () => {
      cancelled = true;
    };
  }, [slug, totalPrice]);

  const [alreadyPlaced, setAlreadyPlaced] = useState<Extract<SubmitBlocked, { status: "already_placed" }> | null>(null);
  // O total é o que o banco vai gravar (mesma cotação do checkout); a soma da sacola só vale enquanto a função não existe.
  const {
    result: quoteResult,
    quote,
    totalChangedFrom,
    retry: retryQuote,
    markTotalChanged,
  } = useCheckoutQuote(
    items.length > 0
      ? { slug, fulfillmentType: "dine_in", items: buildOrderItemsPayload(items), delivery: null, couponCode: null, loyalty: null }
      : null,
  );
  const discount = quote ? quote.discountAmount : (promotion?.discountAmount ?? 0);
  const promotionName = quote ? quote.promotionName : promotion?.name;
  const total = quote ? quote.total : totalPrice - discount;
  const totalLabel = quoteResult === null ? "Calculando..." : formatCurrencyBRL(total);
  // Totem: depois de enviar, mostra o número e volta sozinho ao início.
  useEffect(() => {
    if (doneNumber === null) return;
    const timer = setTimeout(() => resetKiosk(slug), KIOSK_DONE_MS);
    return () => clearTimeout(timer);
  }, [doneNumber, slug]);

  const canSubmit = items.length > 0 && problems.length === 0 && (!kiosk || name.trim().length > 0) && !loading && quoteResult !== null && quoteResult.status !== "error" && (!captchaOn || captchaToken !== null);

  async function handleSubmit() {
    setError(null);
    const valid = validateCheckoutObservation(observation);
    if (!valid.ok) return setError(valid.error);

    setLoading(true);
    const result = await submitTableOrderAction({
      slug,
      tableCode: table.code,
      customerName: name,
      observation,
      items: buildOrderItemsPayload(items),
      idempotencyKey: idempotencyKeyFor(keyName),
      captchaToken: captchaOn ? captchaToken : null,
      expectedTotal: quote?.total ?? null,
    }).catch(() => null);
    if (captchaOn) setCaptchaAttempt((n) => n + 1);
    if (result === null) {
      setError("Não recebemos a confirmação do envio. Toque em enviar de novo: o mesmo pedido não é criado duas vezes.");
      setLoading(false);
      return;
    }
    if (result.status === "total_changed") {
      markTotalChanged(total);
      setLoading(false);
      refresh();
      return;
    }
    if (result.status === "already_placed") {
      discardIdempotencyKey(keyName); // o cliente foi avisado: o próximo envio é outro
      setAlreadyPlaced(result);
      setLoading(false);
      return;
    }
    if (result.status === "error") {
      trackFunnel(slug, "failure");
      setError(result.message);
      setLoading(false);
      refresh();
      return;
    }
    discardIdempotencyKey(keyName); // confirmado: a próxima rodada é um pedido novo
    trackFunnel(slug, "order");
    setSent(true);
    clearBag();
    if (kiosk) {
      // O totem não abre a página do pedido: ela ficaria no histórico para o próximo cliente.
      setName("");
      setObservation("");
      setDoneNumber(result.orderNumber);
      return;
    }
    router.push(`/loja/${slug}/pedido/${result.publicId}`);
  }

  if (doneNumber !== null) {
    return (
      <div className="flex min-h-[70vh] flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-headline-md text-graphite">Pedido enviado!</p>
        <p className="text-[64px] font-extrabold leading-none text-primary">#{doneNumber}</p>
        <p className="max-w-sm text-body-lg text-text-muted">Guarde o número. Chamaremos pelo seu nome; pague no caixa ao retirar.</p>
        <button type="button" onClick={() => resetKiosk(slug)} className="h-14 w-full max-w-sm rounded-xl bg-primary text-base font-bold text-white">
          Novo pedido
        </button>
      </div>
    );
  }

  if (items.length === 0) return null;

  return (
    <div className={captchaOn ? "pb-52 has-[[data-captcha-help]]:pb-96" : "pb-32"}>
      <div className="sticky top-0 z-20 flex items-center gap-2 border-b border-border bg-surface-card/95 px-3.5 py-3 backdrop-blur-md">
        <button
          type="button"
          onClick={() => router.push(`/loja/${slug}/sacola`)}
          aria-label="Voltar para a sacola"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border text-graphite hover:bg-surface-subdued"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
        </button>
        <h1 className="text-headline-sm text-graphite">{kiosk ? "Seu pedido" : `Pedido na mesa ${table.label}`}</h1>
      </div>

      <div className="mx-auto max-w-xl space-y-4 px-3.5 py-4">
        <BagAvailabilityNotice slug={slug} problems={problems} onResolve={() => setError(null)} />

        <section className={CARD}>
          <div>
            <label className="mb-1 block text-label-md text-graphite" htmlFor="tableName">
              {kiosk ? "Seu nome para retirada" : "Seu nome (opcional)"}
            </label>
            <input id="tableName" value={name} maxLength={kiosk ? 40 : 120} autoComplete="off" onChange={(e) => setName(e.target.value)} placeholder="Para chamar quando ficar pronto" className={FIELD} />
          </div>
          <div>
            <label className="mb-1 block text-label-md text-graphite" htmlFor="tableObservation">
              Observações para a cozinha
            </label>
            <textarea id="tableObservation" value={observation} rows={2} onChange={(e) => setObservation(e.target.value)} className={FIELD} />
          </div>
        </section>

        <section className="space-y-2 rounded-2xl border border-border bg-surface-subdued/60 p-4">
          <h2 className="text-body-lg font-bold text-graphite">Resumo</h2>
          <div className="space-y-1 text-xs">
            {items.map((item, index) => (
              <div key={item.key} className="flex justify-between gap-2 text-text-muted">
                <span className="truncate">
                  {item.quantity}x {item.name}
                </span>
                <span className="shrink-0 font-semibold text-graphite">{formatCurrencyBRL(quote?.itemSubtotals[index] ?? item.subtotal)}</span>
              </div>
            ))}
          </div>
          {discount > 0 && (
            <div className="flex justify-between border-t border-border pt-2 text-sm text-emerald">
              <span>Promoção {promotionName}</span>
              <span className="font-semibold">-{formatCurrencyBRL(discount)}</span>
            </div>
          )}
          <div className="flex items-baseline justify-between border-t border-border pt-2 text-headline-sm text-graphite">
            <span>Total deste pedido</span>
            <span>{totalLabel}</span>
          </div>
          <p className="text-body-sm text-text-muted">
            {kiosk ? "Pague no caixa quando retirar o pedido." : "O pagamento é feito no caixa, junto com o restante da conta da mesa."}
          </p>
        </section>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-30 flex justify-center border-t border-border bg-surface-card px-3.5 py-3 shadow-[0_-4px_16px_rgba(0,0,0,0.06)]">
        <div className="w-full max-w-xl space-y-2">
          {alreadyPlaced ? (
            <AlreadyPlacedNotice
              placed={alreadyPlaced}
              contact="chame o atendente"
              destination={kiosk ? "para retirada no balcão" : undefined}
              actionLabel={kiosk ? "Novo pedido" : "Ver meu pedido"}
              onAction={() => {
                if (kiosk) {
                  clearBag();
                  return resetKiosk(slug);
                }
                setSent(true);
                clearBag();
                router.push(`/loja/${slug}/pedido/${alreadyPlaced.publicId}`);
              }}
            />
          ) : (
            <>
              {error && <p className="text-center text-xs font-semibold text-red">{error}</p>}
              <TotalNotices changedFrom={totalChangedFrom} total={quote ? total : null} result={quoteResult} onRetry={retryQuote} />
              {captchaOn && <TurnstileWidget action="pedido" resetKey={captchaAttempt} onToken={setCaptchaToken} whatsapp={storeWhatsapp} attendant={kiosk} />}
              <button
                type="button"
                disabled={!canSubmit}
                onClick={handleSubmit}
                className="flex h-12 w-full items-center justify-center rounded-xl bg-primary px-4 text-sm font-bold text-white hover:bg-primary-container disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loading
                  ? "Enviando pedido..."
                  : quoteResult === null
                    ? "Calculando total..."
                    : totalChangedFrom !== null
                      ? `Confirmar pedido · ${formatCurrencyBRL(total)}`
                      : "Enviar para a cozinha"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
