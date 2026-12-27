"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { trackFunnel } from "@/lib/funnelClient";
import { ArrowLeft } from "lucide-react";
import { TurnstileWidget } from "@/components/security/TurnstileWidget";
import { useBag } from "@/contexts/BagContext";
import { previewPromotionAction, type PromotionPreview } from "@/lib/actions/promotionPreview";
import { submitScheduledOrderAction } from "@/lib/actions/scheduleOrder";
import {
  PAYMENT_METHOD_LABELS,
  buildOrderItemsPayload,
  validateCheckoutObservation,
  validateCustomerName,
  validateCustomerPhone, toNationalPhone,
  type PaymentMethod,
} from "@/lib/checkout";
import type { SlotDay } from "@/lib/scheduling";
import { formatCurrencyBRL } from "@/lib/store";
import { BagAvailabilityNotice } from "./BagAvailabilityNotice";
import { useBagAvailability } from "./useBagAvailability";
import { useCheckoutQuote } from "./useCheckoutQuote";
import { discardIdempotencyKey, idempotencyKeyFor, scheduleKeyName } from "@/lib/idempotencyStorage";
import { AlreadyPlacedNotice, TotalNotices } from "./TotalNotices";
import type { SubmitBlocked } from "@/lib/checkoutQuote";

const FIELD =
  "w-full rounded-xl border border-border bg-surface-card min-h-11 px-3 py-2.5 text-body-md text-graphite placeholder:text-slate-400 focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15";
const CARD = "space-y-3 rounded-2xl border border-border bg-surface-card p-4 shadow-card";
const CHOICE = (on: boolean) => `min-h-11 rounded-xl border-2 px-3 py-2 text-label-md ${on ? "border-primary bg-primary/5 text-primary" : "border-border text-graphite"}`;

export function ScheduleCheckoutClient({ slug, days, methods, storeWhatsapp }: { slug: string; days: SlotDay[]; methods: PaymentMethod[]; storeWhatsapp?: string | null }) {
  const router = useRouter();
  const { items, hydrated, totalPrice, clearBag } = useBag();
  const { problems, refresh } = useBagAvailability(slug, items);
  const [dayKey, setDayKey] = useState(days[0]?.key ?? "");
  const [slot, setSlot] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [method, setMethod] = useState<PaymentMethod | null>(methods[0] ?? null);
  const [observation, setObservation] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [promotion, setPromotion] = useState<PromotionPreview>(null);
  const keyName = scheduleKeyName(slug);
  const captchaOn = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaAttempt, setCaptchaAttempt] = useState(0);
  const day = days.find((d) => d.key === dayKey) ?? days[0];
  // Janela que lotou enquanto o cliente preenchia some da lista: não deixa a escolha antiga valer.
  const chosen = slot && days.some((d) => d.slots.some((s) => s.value === slot)) ? slot : null;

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
      ? { slug, fulfillmentType: "pickup", items: buildOrderItemsPayload(items), delivery: null, couponCode: null, loyalty: null }
      : null,
  );
  const discount = quote ? quote.discountAmount : (promotion?.discountAmount ?? 0);
  const promotionName = quote ? quote.promotionName : promotion?.name;
  const total = quote ? quote.total : totalPrice - discount;
  const totalLabel = quoteResult === null ? "Calculando..." : formatCurrencyBRL(total);
  const canSubmit = items.length > 0 && problems.length === 0 && chosen !== null && method !== null && !loading && quoteResult !== null && quoteResult.status !== "error" && (!captchaOn || captchaToken !== null);

  async function handleSubmit() {
    setError(null);
    if (!chosen || !method) return;
    for (const check of [validateCustomerName(name), validateCustomerPhone(phone), validateCheckoutObservation(observation)]) {
      if (!check.ok) return setError(check.error);
    }
    setLoading(true);
    const result = await submitScheduledOrderAction({
      slug,
      scheduledFor: chosen,
      customerName: name,
      customerPhone: phone,
      paymentMethod: method,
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
      router.refresh(); // vagas atualizadas
      return;
    }
    discardIdempotencyKey(keyName);
    trackFunnel(slug, "order");
    setSent(true);
    clearBag();
    router.push(`/loja/${slug}/pedido/${result.publicId}`);
  }

  if (items.length === 0) return null;

  return (
    <div className={captchaOn ? "pb-52 has-[[data-captcha-help]]:pb-96" : "pb-32"}>
      <div className="sticky top-0 z-20 flex items-center gap-2 border-b border-border bg-surface-card/95 px-3.5 py-3 backdrop-blur-md">
        <Link href={`/loja/${slug}/sacola`} aria-label="Voltar para a sacola" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border text-graphite">
          <ArrowLeft className="h-4 w-4" aria-hidden />
        </Link>
        <h1 className="text-headline-sm text-graphite">Agendar retirada</h1>
      </div>

      <div className="mx-auto max-w-xl space-y-4 px-3.5 py-4">
        <BagAvailabilityNotice slug={slug} problems={problems} onResolve={() => setError(null)} />

        <section className={CARD}>
          <h2 className="text-body-lg font-bold text-graphite">Quando você vai retirar?</h2>
          <div className="flex flex-wrap gap-2">
            {days.map((d) => (
              <button key={d.key} type="button" aria-pressed={d.key === day?.key} onClick={() => { setDayKey(d.key); setSlot(null); }} className={CHOICE(d.key === day?.key)}>
                {d.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2 whitespace-nowrap sm:grid-cols-3" role="group" aria-label="Horários disponíveis">
            {day?.slots.map((s) => (
              <button key={s.value} type="button" aria-pressed={chosen === s.value} onClick={() => setSlot(s.value)} className={CHOICE(chosen === s.value)}>
                {s.label}
              </button>
            ))}
          </div>
        </section>

        <section className={CARD}>
          <label className="block text-label-md text-graphite" htmlFor="scheduleName">
            Nome
          </label>
          <input id="scheduleName" autoComplete="name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="Seu nome" className={FIELD} />
          <label className="block text-label-md text-graphite" htmlFor="schedulePhone">
            WhatsApp/telefone
          </label>
          <input id="schedulePhone" autoComplete="tel" value={phone} inputMode="tel" onChange={(e) => setPhone(toNationalPhone(e.target.value))} placeholder="(11) 91234-5678" className={FIELD} />
          <label className="block text-label-md text-graphite" htmlFor="scheduleObservation">
            Observações
          </label>
          <textarea id="scheduleObservation" value={observation} rows={2} onChange={(e) => setObservation(e.target.value)} className={FIELD} />
        </section>

        <section className={CARD}>
          <h2 className="text-body-lg font-bold text-graphite">Pagamento na retirada</h2>
          <div className="grid grid-cols-3 gap-2">
            {methods.map((m) => (
              <button key={m} type="button" aria-pressed={method === m} onClick={() => setMethod(m)} className={CHOICE(method === m)}>
                {m === "card" ? "Cartão" : PAYMENT_METHOD_LABELS[m]}
              </button>
            ))}
          </div>
          {discount > 0 && (
            <div className="flex justify-between text-sm text-emerald">
              <span>Promoção {promotionName}</span>
              <span className="font-semibold">-{formatCurrencyBRL(discount)}</span>
            </div>
          )}
          <div className="flex items-baseline justify-between border-t border-border pt-2 text-headline-sm text-graphite">
            <span>Total</span>
            <span>{totalLabel}</span>
          </div>
          <p className="text-body-sm text-text-muted">
            Seu nome e telefone são enviados ao restaurante. Veja a{" "}
            <Link href="/privacidade" target="_blank" className="font-semibold text-primary underline">
              Política de Privacidade
            </Link>
            .
          </p>
        </section>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-30 flex justify-center border-t border-border bg-surface-card px-3.5 py-3 shadow-[0_-4px_16px_rgba(0,0,0,0.06)]">
        <div className="w-full max-w-xl space-y-2">
          {alreadyPlaced ? (
            <AlreadyPlacedNotice
              placed={alreadyPlaced}
              actionLabel="Ver meu pedido"
              onAction={() => {
                setSent(true);
                clearBag();
                router.push(`/loja/${slug}/pedido/${alreadyPlaced.publicId}`);
              }}
            />
          ) : (
            <>
              {error && <p className="text-center text-xs font-semibold text-red">{error}</p>}
              <TotalNotices changedFrom={totalChangedFrom} total={quote ? total : null} result={quoteResult} onRetry={retryQuote} />
              {captchaOn && <TurnstileWidget action="pedido" resetKey={captchaAttempt} onToken={setCaptchaToken} whatsapp={storeWhatsapp} />}
              <button type="button" disabled={!canSubmit} onClick={handleSubmit} className="flex h-12 w-full items-center justify-center rounded-xl bg-primary px-4 text-sm font-bold text-white hover:bg-primary-container disabled:cursor-not-allowed disabled:opacity-50">
                {loading
                  ? "Agendando..."
                  : !chosen
                    ? "Escolha um horário"
                    : quoteResult === null
                      ? "Calculando total..."
                      : totalChangedFrom !== null
                        ? `Confirmar pedido · ${formatCurrencyBRL(total)}`
                        : "Confirmar retirada agendada"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
