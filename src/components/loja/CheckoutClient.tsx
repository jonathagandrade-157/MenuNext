"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useBag } from "@/contexts/BagContext";
import { submitOrderAction, type SubmitOrderResult } from "@/lib/actions/orders";
import { setCartReminderAction } from "@/lib/actions/cartReminder";
import { normalizeBrazilPhone } from "@/lib/whatsappNotify";
import { isOutOfAreaMessage } from "@/lib/funnel";
import { trackFunnel } from "@/lib/funnelClient";
import { TurnstileWidget } from "@/components/security/TurnstileWidget";
import { getCheckoutQuoteAction } from "@/lib/actions/checkoutQuote";
import type { CheckoutQuoteRequest, CheckoutQuoteResult } from "@/lib/checkoutQuote";
import { validateCouponAction } from "@/lib/actions/couponValidate";
import { previewPromotionAction, type PromotionPreview } from "@/lib/actions/promotionPreview";
import { pickBestDiscount } from "@/lib/promotions";
import { formatCepInput, isCompleteCep, lookupCep } from "@/lib/cep";
import {
  PAYMENT_METHOD_LABELS,
  buildOrderItemsPayload,
  generateIdempotencyKey,
  validateChangeFor,
  validateCheckoutObservation,
  validateCustomerName,
  validateCustomerPhone,
  validateDeliveryAddress,
  validateMinimumOrder,
  fulfillmentOptions,
  minimumOrderFor,
  type PaymentMethod,
} from "@/lib/checkout";
import { parseMoneyInput } from "@/lib/products";
import { formatCurrencyBRL } from "@/lib/store";
import { BagAvailabilityNotice } from "./BagAvailabilityNotice";
import { useBagAvailability } from "./useBagAvailability";
import { getCheckoutDelayAction } from "@/lib/actions/deliveryDelay";
import { adjustEstimate, type DeliveryDelay } from "@/lib/deliveryDelay";
import { ArrowLeft, Banknote, Bike, CreditCard, QrCode, Store, type LucideIcon } from "lucide-react";
import { LoyaltySection, type LoyaltyChoice } from "./LoyaltySection";
import { loyaltyDiscountFor, type LoyaltyStatus } from "@/lib/loyalty";

function idempotencyStorageKey(slug: string): string {
  return `menunext-checkout-idem-${slug}`;
}

/** Lê a chave de idempotência da sessão (sobrevive a reload da página
 * durante o mesmo checkout) ou gera uma nova. Nunca regenerada só porque o
 * componente remontou — só quando o pedido anterior foi concluído (ver
 * limpeza no sucesso, abaixo). */
function readOrCreateIdempotencyKey(slug: string): string {
  try {
    const existing = window.sessionStorage.getItem(idempotencyStorageKey(slug));
    if (existing) return existing;
    const created = generateIdempotencyKey();
    window.sessionStorage.setItem(idempotencyStorageKey(slug), created);
    return created;
  } catch {
    return generateIdempotencyKey();
  }
}

const PAYMENT_ICONS: Record<string, LucideIcon> = { pix: QrCode, cash: Banknote, card: CreditCard };

const FULFILLMENT_CHOICES = {
  delivery: { label: "Entrega", hint: "Receber no meu endereço", icon: Bike },
  pickup: { label: "Retirar no local", hint: "Buscar na loja, sem taxa", icon: Store },
} as const;

const SECTION_CARD = "space-y-3 rounded-2xl border border-border bg-surface-card p-4 shadow-card";

function SectionTitle({ step, title }: { step: number; title: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 text-label-md text-primary">{step}</span>
      <h2 className="text-body-lg font-bold text-graphite">{title}</h2>
    </div>
  );
}

export function CheckoutClient({
  slug,
  estimatedMin,
  estimatedMax,
  initialDelay,
  deliveryFeeMethod,
  deliveryRadiusKm,
  minimumOrderValue,
  paymentPix,
  paymentCash,
  paymentCard,
  loyaltyRule = null,
  whatsappNotices = false,
  cartReminders = false,
  serviceDelivery,
  servicePickup,
  pickupAddress = null,
  storeWhatsapp = null,
}: {
  slug: string;
  estimatedMin: number | null;
  estimatedMax: number | null;
  initialDelay: DeliveryDelay | null;
  deliveryFeeMethod: "fixed" | "per_km";
  deliveryRadiusKm: number | null;
  minimumOrderValue: number | null;
  paymentPix: boolean;
  paymentCash: boolean;
  paymentCard: boolean;
  /** JON-207: null = loja sem fidelidade. */
  loyaltyRule?: LoyaltyStatus | null;
  /** JON-215: avisos automáticos ligados (hoje só simulados). */
  whatsappNotices?: boolean;
  /** JON-216: lembrete de carrinho ligado (hoje só simulado). */
  cartReminders?: boolean;
  /** JON-231: modalidades que a loja ligou (ao menos uma). */
  serviceDelivery: boolean;
  servicePickup: boolean;
  /** Endereço da loja em uma linha; null quando não há o que mostrar. */
  pickupAddress?: string | null;
  storeWhatsapp?: string | null;
}) {
  const router = useRouter();
  // O prazo pode mudar com o checkout aberto (pico ligado ou expirado): confere de tempos em tempos.
  const [delay, setDelay] = useState(initialDelay);
  useEffect(() => {
    const update = () =>
      void getCheckoutDelayAction(slug)
        .then((result) => result && setDelay(result.delay))
        .catch(() => {});
    const timer = setInterval(update, 60_000);
    window.addEventListener("focus", update);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", update);
    };
  }, [slug]);
  const estimate = adjustEstimate(estimatedMin, estimatedMax, delay);
  const { items, hydrated, totalPrice, clearBag } = useBag();
  const { problems, refresh: refreshAvailability } = useBagAvailability(slug, items);

  const availablePaymentMethods = useMemo<PaymentMethod[]>(() => {
    const list: PaymentMethod[] = [];
    if (paymentPix) list.push("pix");
    if (paymentCash) list.push("cash");
    if (paymentCard) list.push("card");
    return list;
  }, [paymentPix, paymentCash, paymentCard]);

  const options = fulfillmentOptions(serviceDelivery, servicePickup);
  const canChoose = options.length > 1;
  const [fulfillment, setFulfillment] = useState(options[0] ?? "delivery");
  const isPickup = fulfillment === "pickup";
  const minimumOrder = minimumOrderFor(fulfillment, minimumOrderValue);

  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [zip, setZip] = useState("");
  const [street, setStreet] = useState("");
  const [number, setNumber] = useState("");
  const [complement, setComplement] = useState("");
  const [neighborhood, setNeighborhood] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [reference, setReference] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | null>(availablePaymentMethods[0] ?? null);
  const [changeForInput, setChangeForInput] = useState("");
  const [observation, setObservation] = useState("");
  const [loading, setLoading] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  /** Total que estava na tela quando o banco recusou por ter mudado, e o pedido a que ele se referia. */
  const [totalChanged, setTotalChanged] = useState<{ from: number; request: string } | null>(null);
  const [alreadyPlaced, setAlreadyPlaced] = useState<Extract<SubmitOrderResult, { status: "already_placed" }> | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  // Anti-robô (Turnstile): só existe quando a chave pública está configurada. Token de uso único: a cada tentativa o
  // widget é reiniciado e o botão espera o token novo.
  const [loyalty, setLoyalty] = useState<LoyaltyChoice>({ token: null, status: null, redeem: false });
  const captchaOn = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [whatsappOptIn, setWhatsappOptIn] = useState(false);
  const [cartConsent, setCartConsent] = useState(false);
  const remindedPhone = useRef<string | null>(null);

  // JON-216: só guarda o telefone depois de marcado; desmarcar (ou trocar o número) apaga o anterior.
  useEffect(() => {
    if (!cartReminders) return;
    const phone = cartConsent ? normalizeBrazilPhone(customerPhone) : null;
    if (phone === remindedPhone.current) return;
    const timer = setTimeout(() => {
      const previous = remindedPhone.current;
      remindedPhone.current = phone;
      if (previous) void setCartReminderAction(slug, previous, false);
      if (phone) void setCartReminderAction(slug, phone, true);
    }, 1200);
    return () => clearTimeout(timer);
  }, [cartReminders, cartConsent, customerPhone, slug]);
  const [captchaAttempt, setCaptchaAttempt] = useState(0);

  // Cupom de desconto (área "Marketing" do redesign) — preview sem efeito
  // colateral via validate_coupon (não incrementa uses_count; só
  // create_order faz isso de verdade na redenção). O desconto mostrado
  // aqui é só prévia — create_order recalcula e revalida tudo de novo ao
  // criar o pedido, mesmo padrão já usado para o frete por distância
  // (quote, abaixo).
  const [couponInput, setCouponInput] = useState("");
  const [couponApplied, setCouponApplied] = useState<{ code: string; discountAmount: number } | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [couponValidating, setCouponValidating] = useState(false);

  // Promoção automática: prévia do desconto que entra sozinho (preview_promotion, só leitura). Não acumula
  // com cupom — vale o maior, igual a create_order, que recalcula tudo ao criar o pedido.
  const [promotion, setPromotion] = useState<PromotionPreview>(null);

  const addressComplete = Boolean(street.trim() && number.trim() && neighborhood.trim() && city.trim());

  // Busca automática de endereço por CEP (Sprint 3) — só preenche
  // rua/bairro/cidade/estado; número/complemento/referência nunca são
  // tocados por isto. Só dispara quando o CEP tem os 8 dígitos completos
  // (nunca a cada tecla) e nunca bloqueia o formulário: se a busca falhar,
  // os campos continuam editáveis manualmente.
  const [cepStatus, setCepStatus] = useState<"idle" | "loading" | "found" | "not_found" | "error">("idle");
  const cepRequestId = useRef(0);

  function handleZipChange(value: string) {
    const formatted = formatCepInput(value);
    setZip(formatted);
    if (!isCompleteCep(formatted)) setCepStatus("idle");
  }

  useEffect(() => {
    if (!isCompleteCep(zip)) return;

    const requestId = ++cepRequestId.current;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCepStatus("loading");

    const timeoutId = setTimeout(async () => {
      const result = await lookupCep(zip);
      if (cepRequestId.current !== requestId) return; // resposta de um CEP já substituído — ignorar
      if (!result.ok) {
        setCepStatus(result.reason === "not_found" ? "not_found" : "error");
        return;
      }
      setCepStatus("found");
      setStreet(result.address.street);
      setNeighborhood(result.address.neighborhood);
      setCity(result.address.city);
      setState(result.address.state);
    }, 400);

    return () => clearTimeout(timeoutId);
  }, [zip]);

  useEffect(() => {
    // sessionStorage só existe no client — não dá pra usar isso num
    // useState(() => ...) porque o SSR não tem acesso a window (mesmo
    // motivo da hidratação da sacola em BagContext.tsx).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIdempotencyKey(readOrCreateIdempotencyKey(slug));
  }, [slug]);

  // Sacola vazia não deve chegar ao checkout — exceto durante o próprio
  // redirecionamento de sucesso (clearBag esvazia a sacola antes de navegar
  // para a confirmação, e não queremos que este efeito "sequestre" essa
  // navegação de volta para a sacola).
  useEffect(() => {
    if (hydrated && items.length === 0 && !redirecting) {
      router.replace(`/loja/${slug}/sacola`);
    }
  }, [hydrated, items.length, redirecting, router, slug]);

  // TOTAL-CHECKOUT: taxa, mínimo, frete grátis, descontos e total vêm do banco (getCheckoutQuoteAction), com a
  // mesma regra do create_order. Nada de preço é decidido aqui.
  const needsDistance = !isPickup && (deliveryRadiusKm !== null || deliveryFeeMethod === "per_km");
  const fullAddress = needsDistance && addressComplete;
  const quoteRequest: CheckoutQuoteRequest = {
    slug,
    fulfillmentType: fulfillment,
    items: buildOrderItemsPayload(items),
    // Fora da entrega por distância só o bairro pesa: o resto do endereço não dispara nova cotação.
    delivery: isPickup
      ? null
      : {
          zip: fullAddress ? zip : "",
          street: fullAddress ? street : "",
          number: fullAddress ? number : "",
          neighborhood,
          city: fullAddress ? city : "",
          state: fullAddress ? state : "",
        },
    couponCode: couponApplied?.code ?? null,
    loyalty: loyaltyRule && loyalty.token ? { token: loyalty.token, redeem: loyalty.redeem } : null,
  };
  const [quoteRefresh, setQuoteRefresh] = useState(0);
  const requestKey = JSON.stringify(quoteRequest);
  const quoteKey = items.length > 0 ? `[${quoteRefresh},${requestKey}]` : null;
  const [quoted, setQuoted] = useState<{ key: string; result: CheckoutQuoteResult } | null>(null);
  /** null = ainda calculando para o que está na tela. */
  const quoteResult = quoted && quoted.key === quoteKey ? quoted.result : null;

  useEffect(() => {
    if (!quoteKey) return;
    let cancelled = false;
    const timeoutId = setTimeout(async () => {
      const [, request] = JSON.parse(quoteKey) as [number, CheckoutQuoteRequest];
      const result = await getCheckoutQuoteAction(request).catch(
        (): CheckoutQuoteResult => ({ status: "error", message: "Não foi possível calcular o total. Confira sua conexão." }),
      );
      if (cancelled) return;
      setQuoted({ key: quoteKey, result });
      if (result.status === "error" && isOutOfAreaMessage(result.message)) trackFunnel(request.slug, "out_of_area");
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
  }, [quoteKey]);

  const quote = quoteResult?.status === "ok" ? quoteResult.quote : null;
  const subtotal = quote?.subtotal ?? totalPrice;
  const appliedDiscount = pickBestDiscount(
    couponApplied?.discountAmount ?? 0,
    promotion ? { name: promotion.name, amount: promotion.discountAmount } : null
  );
  const discountAmount = quote ? quote.discountAmount : appliedDiscount.amount;
  const promotionName = quote ? quote.promotionName : appliedDiscount.kind === "promotion" ? appliedDiscount.name : null;
  const loyaltyDiscount = quote
    ? quote.loyaltyDiscount
    : loyaltyDiscountFor(loyalty.status, loyalty.redeem, totalPrice, discountAmount);
  // Sem cotação (calculando, ou banco sem a função) o total é só o dos itens e a tela diz que falta a entrega.
  const total = quote ? quote.total : subtotal - discountAmount - loyaltyDiscount;
  const feeToAgree = !isPickup && (quote?.feeToAgree ?? false);
  const feeMissing = !isPickup && (quote === null || quote.deliveryFee === null || quote.feeToAgree);
  const expectedTotal = quote && (isPickup || quote.deliveryFee !== null) ? quote.total : null;
  const effectiveMinimum = isPickup ? null : quote ? quote.minimumOrderValue : minimumOrder;
  // Some quando o cliente muda o pedido: aí o novo total não se compara mais com o de antes.
  const totalChangedFrom = totalChanged?.request === requestKey ? totalChanged.from : null;
  const changeForValue = changeForInput.trim() ? parseMoneyInput(changeForInput) : null;

  const deliveryFeeLabel = isPickup
    ? "Sem taxa"
    : feeToAgree
      ? "A combinar"
      : quote && quote.deliveryFee !== null
        ? quote.deliveryFee === 0
          ? "Grátis"
          : formatCurrencyBRL(quote.deliveryFee)
        : quote
          ? "Informe o bairro"
          : quoteResult === null
            ? "Calculando..."
            : quoteResult.status === "unavailable"
              ? "Será confirmada"
              : quoteResult.status === "pending"
                ? "Informe o endereço"
                : "—";

  useEffect(() => {
    let cancelled = false;
    void previewPromotionAction(slug, totalPrice).then((result) => {
      if (!cancelled) setPromotion(result);
    });
    return () => {
      cancelled = true;
    };
  }, [slug, totalPrice]);

  async function handleApplyCoupon() {
    const code = couponInput.trim();
    if (!code) return;
    setCouponError(null);
    setCouponValidating(true);
    const result = await validateCouponAction(slug, code, totalPrice);
    setCouponValidating(false);
    if (result.status === "error") {
      setCouponApplied(null);
      setCouponError(result.message);
      return;
    }
    setCouponApplied({ code: result.code, discountAmount: result.discountAmount });
  }

  function handleRemoveCoupon() {
    setCouponApplied(null);
    setCouponInput("");
    setCouponError(null);
  }

  const canSubmit =
    availablePaymentMethods.length > 0 &&
    paymentMethod !== null &&
    items.length > 0 &&
    problems.length === 0 &&
    !loading &&
    (!captchaOn || captchaToken !== null) &&
    quoteResult !== null &&
    quoteResult.status !== "error";

  function finishOrder(publicId: string) {
    setRedirecting(true);
    try {
      window.sessionStorage.removeItem(idempotencyStorageKey(slug));
    } catch {
      // sessionStorage indisponível — sem impacto: a próxima chave só seria
      // reaproveitada dentro da mesma aba de qualquer forma.
    }
    clearBag();
    router.push(`/loja/${slug}/pedido/${publicId}`);
  }

  async function handleSubmit() {
    setErrorMessage(null);

    if (!paymentMethod || !idempotencyKey) return;

    const nameValidation = validateCustomerName(customerName);
    if (!nameValidation.ok) return setErrorMessage(nameValidation.error);

    const phoneValidation = validateCustomerPhone(customerPhone);
    if (!phoneValidation.ok) return setErrorMessage(phoneValidation.error);

    if (!isPickup) {
      const addressValidation = validateDeliveryAddress({ zip, street, number, neighborhood, city, state });
      if (!addressValidation.ok) return setErrorMessage(addressValidation.error);
    }

    if (!isPickup && expectedTotal === null && quoteResult?.status !== "unavailable") {
      return setErrorMessage("Aguarde o cálculo do frete para este endereço.");
    }

    const minimumOrderValidation = validateMinimumOrder(subtotal, effectiveMinimum);
    if (!minimumOrderValidation.ok) {
      const fix = canChoose ? "Adicione itens ou escolha Retirar no local." : "Adicione mais itens à sacola.";
      return setErrorMessage(`${minimumOrderValidation.error} ${fix}`);
    }

    if (paymentMethod === "cash" && changeForInput.trim()) {
      if (changeForValue === null) return setErrorMessage("Informe um valor de troco válido.");
      const changeValidation = validateChangeFor(changeForValue, total);
      if (!changeValidation.ok) return setErrorMessage(changeValidation.error);
    }

    const observationValidation = validateCheckoutObservation(observation);
    if (!observationValidation.ok) return setErrorMessage(observationValidation.error);

    if (captchaOn && !captchaToken) return setErrorMessage("Aguarde a verificação de segurança terminar e tente de novo.");

    setLoading(true);
    const result = await submitOrderAction({
      slug,
      customerName,
      customerPhone,
      fulfillmentType: fulfillment,
      delivery: isPickup ? null : { zip, street, number, complement, neighborhood, city, state, reference },
      paymentMethod,
      changeFor: paymentMethod === "cash" ? changeForValue : null,
      observation,
      items: buildOrderItemsPayload(items),
      idempotencyKey,
      couponCode: couponApplied?.code ?? null,
      loyalty: loyaltyRule && loyalty.token ? { token: loyalty.token, redeem: loyaltyDiscount > 0 } : null,
      captchaToken: captchaOn ? captchaToken : null,
      whatsappOptIn: whatsappNotices && whatsappOptIn,
      expectedTotal,
    }).catch(() => null);
    if (captchaOn) setCaptchaAttempt((n) => n + 1); // o token foi gasto (com sucesso ou não): pede outro

    if (result === null) {
      setErrorMessage("Não recebemos a confirmação do envio. Toque em finalizar de novo: o mesmo pedido não é criado duas vezes.");
      setLoading(false);
      return;
    }
    if (result.status === "total_changed") {
      setTotalChanged({ from: total, request: requestKey });
      setQuoteRefresh((n) => n + 1);
      setLoading(false);
      refreshAvailability();
      return;
    }
    if (result.status === "already_placed") {
      setAlreadyPlaced(result);
      setLoading(false);
      return;
    }
    if (result.status === "error") {
      trackFunnel(slug, isOutOfAreaMessage(result.message) ? "out_of_area" : "failure");
      setErrorMessage(result.message);
      setLoading(false);
      refreshAvailability(); // se foi item que acabou, o aviso diz qual
      return;
    }

    trackFunnel(slug, "order");
    finishOrder(result.publicId);
  }

  if (items.length === 0) return null;

  return (
    <div className={captchaOn ? "pb-52" : "pb-32"}>
      <div className="sticky top-0 z-20 flex items-center gap-2 border-b border-border bg-surface-card/95 px-3.5 py-3 backdrop-blur-md">
        <button
          type="button"
          onClick={() => router.push(`/loja/${slug}/sacola`)}
          aria-label="Voltar para a sacola"
          className="flex h-9 w-9 items-center justify-center rounded-full border border-border text-graphite hover:bg-surface-subdued"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
        </button>
        <h1 className="text-headline-sm text-graphite">Finalizar pedido</h1>
      </div>

      <div className="px-3.5 py-4 lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start lg:gap-6">
      <div className="space-y-5">
        <BagAvailabilityNotice slug={slug} problems={problems} onResolve={() => setErrorMessage(null)} />
        {availablePaymentMethods.length === 0 && (
          <div className="rounded-xl border border-amber/20 bg-amber/10 px-3.5 py-2.5 text-xs font-medium text-amber">
            Esta loja ainda não concluiu a configuração de pagamento. Tente novamente mais tarde.
          </div>
        )}
        {effectiveMinimum !== null && subtotal < effectiveMinimum && (
          <div className="rounded-xl border border-amber/20 bg-amber/10 px-3.5 py-2.5 text-xs font-medium text-amber">
            {canChoose
              ? `Pedido mínimo de ${formatCurrencyBRL(effectiveMinimum)} para entrega. Adicione mais itens à sacola ou escolha Retirar no local.`
              : `Pedido mínimo de ${formatCurrencyBRL(effectiveMinimum)}. Adicione mais itens à sacola para continuar.`}
          </div>
        )}

        <section className={SECTION_CARD}>
          <SectionTitle step={1} title="Seus dados" />
          <div>
            <label className="mb-1 block text-label-md text-graphite" htmlFor="customerName">
              Nome
            </label>
            <input
              id="customerName"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Seu nome"
              className="w-full rounded-xl border border-border bg-surface-card px-3 py-2.5 text-body-md text-graphite placeholder:text-slate-400 focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15"
            />
          </div>
          <div>
            <label className="mb-1 block text-label-md text-graphite" htmlFor="customerPhone">
              WhatsApp/telefone
            </label>
            <input
              id="customerPhone"
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              placeholder="(11) 91234-5678"
              inputMode="tel"
              className="w-full rounded-xl border border-border bg-surface-card px-3 py-2.5 text-body-md text-graphite placeholder:text-slate-400 focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15"
            />
          </div>
        </section>

        <section className={SECTION_CARD}>
          <SectionTitle
            step={2}
            title={canChoose ? "Como você quer receber?" : isPickup ? "Retirada no local" : "Endereço de entrega"}
          />

          {canChoose && (
            <fieldset className="grid grid-cols-2 gap-2">
              <legend className="sr-only">Entrega ou retirada</legend>
              {options.map((option) => {
                const { label, hint, icon: Icon } = FULFILLMENT_CHOICES[option];
                return (
                  <label key={option} className="cursor-pointer">
                    <input
                      type="radio"
                      name="fulfillment"
                      value={option}
                      checked={fulfillment === option}
                      onChange={() => {
                        setFulfillment(option);
                        setErrorMessage(null);
                      }}
                      className="peer sr-only"
                    />
                    <span
                      className={`flex h-full min-h-11 flex-col items-center gap-1 rounded-xl border-2 px-2 py-3 text-center text-label-md transition-colors peer-focus-visible:ring-[3px] peer-focus-visible:ring-primary/40 ${
                        fulfillment === option
                          ? "border-primary bg-primary/5 text-primary"
                          : "border-border text-graphite hover:bg-surface-subdued"
                      }`}
                    >
                      <Icon className="h-5 w-5" aria-hidden />
                      {label}
                      <span className="text-body-sm font-normal text-text-muted">{hint}</span>
                    </span>
                  </label>
                );
              })}
            </fieldset>
          )}

          {isPickup ? (
            <div className="space-y-2 rounded-xl border border-border bg-surface-subdued/60 px-3.5 py-2.5 text-sm">
              {pickupAddress ? (
                <p className="text-text-muted">
                  Retire em: <span className="font-semibold text-graphite">{pickupAddress}</span>
                </p>
              ) : (
                <>
                  <p className="text-text-muted">Confirme o endereço com a loja antes de ir buscar o pedido.</p>
                  {storeWhatsapp && (
                    <a
                      href={`https://wa.me/55${storeWhatsapp}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-11 items-center font-semibold text-primary underline"
                    >
                      Perguntar o endereço pelo WhatsApp
                    </a>
                  )}
                </>
              )}
              {estimate && (
                <p className="text-text-muted">
                  Tempo estimado{estimate.busy ? " (movimento alto)" : ""}:{" "}
                  <span className="font-semibold text-graphite">
                    {estimate.min}–{estimate.max} min
                  </span>
                </p>
              )}
            </div>
          ) : (
            <>
            <div>
              <input
                value={zip}
                onChange={(e) => handleZipChange(e.target.value)}
                placeholder="CEP"
                inputMode="numeric"
                maxLength={9}
                className="w-full rounded-xl border border-border bg-surface-card px-3 py-2.5 text-body-md text-graphite placeholder:text-slate-400 focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15"
              />
              {cepStatus === "loading" && <p className="mt-1 text-xs text-text-muted">Buscando endereço...</p>}
              {cepStatus === "found" && <p className="mt-1 text-xs font-semibold text-emerald">✓ Endereço encontrado.</p>}
              {cepStatus === "not_found" && (
                <p className="mt-1 text-xs font-semibold text-red">CEP não encontrado. Confira o número informado.</p>
              )}
              {cepStatus === "error" && (
                <p className="mt-1 text-xs text-text-muted">
                  Não foi possível buscar o CEP agora. Preencha o endereço manualmente.
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <input
                value={street}
                onChange={(e) => setStreet(e.target.value)}
                placeholder="Rua"
                className="col-span-2 rounded-xl border border-border bg-surface-card px-3 py-2.5 text-body-md text-graphite placeholder:text-slate-400 focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15"
              />
              <input
                value={number}
                onChange={(e) => setNumber(e.target.value)}
                placeholder="Número"
                className="rounded-xl border border-border bg-surface-card px-3 py-2.5 text-body-md text-graphite placeholder:text-slate-400 focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15"
              />
              <input
                value={complement}
                onChange={(e) => setComplement(e.target.value)}
                placeholder="Complemento (opcional)"
                className="rounded-xl border border-border bg-surface-card px-3 py-2.5 text-body-md text-graphite placeholder:text-slate-400 focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15"
              />
              <input
                value={neighborhood}
                onChange={(e) => setNeighborhood(e.target.value)}
                placeholder="Bairro"
                className="col-span-2 rounded-xl border border-border bg-surface-card px-3 py-2.5 text-body-md text-graphite placeholder:text-slate-400 focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15"
              />
              <input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Cidade"
                className="rounded-xl border border-border bg-surface-card px-3 py-2.5 text-body-md text-graphite placeholder:text-slate-400 focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15"
              />
              <input
                value={state}
                onChange={(e) => setState(e.target.value)}
                placeholder="UF"
                maxLength={2}
                className="rounded-xl border border-border bg-surface-card px-3 py-2.5 text-body-md uppercase text-graphite placeholder:text-slate-400 focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15"
              />
              <input
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="Referência (opcional)"
                className="col-span-2 rounded-xl border border-border bg-surface-card px-3 py-2.5 text-body-md text-graphite placeholder:text-slate-400 focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15"
              />
            </div>

            {quote && quote.distanceKm !== null && (
              <p className="rounded-xl border border-border bg-surface-subdued/60 px-3.5 py-2.5 text-sm text-text-muted">
                Distância estimada: <span className="font-semibold text-graphite">{quote.distanceKm.toFixed(1)} km</span>
              </p>
            )}
            {quoteResult?.status === "unavailable" && (
              <p className="rounded-xl border border-amber/20 bg-amber/10 px-3.5 py-2.5 text-sm font-medium text-amber">
                A taxa de entrega deste endereço será confirmada pela loja.
              </p>
            )}
            </>
          )}
        </section>

        {availablePaymentMethods.length > 0 && (
          <section className={SECTION_CARD}>
            <SectionTitle step={3} title="Como você vai pagar?" />
            <div className="grid grid-cols-3 gap-2">
              {availablePaymentMethods.map((method) => {
                const Icon = PAYMENT_ICONS[method] ?? CreditCard;
                return (
                  <button
                    key={method}
                    type="button"
                    aria-pressed={paymentMethod === method}
                    onClick={() => setPaymentMethod(method)}
                    className={`flex flex-col items-center gap-1.5 rounded-xl border-2 px-2 py-3 text-label-md transition-colors ${
                      paymentMethod === method
                        ? "border-primary bg-primary/5 text-primary"
                        : "border-border text-graphite hover:bg-surface-subdued"
                    }`}
                  >
                    <Icon className="h-5 w-5" aria-hidden />
                    {PAYMENT_METHOD_LABELS[method]}
                  </button>
                );
              })}
            </div>
            {paymentMethod === "cash" && (
              <div>
                <label className="mb-1 block text-label-md text-graphite" htmlFor="changeFor">
                  Troco para (opcional)
                </label>
                <input
                  id="changeFor"
                  value={changeForInput}
                  onChange={(e) => setChangeForInput(e.target.value)}
                  placeholder="Ex.: 50,00"
                  inputMode="decimal"
                  className="w-full rounded-xl border border-border bg-surface-card px-3 py-2.5 text-body-md text-graphite placeholder:text-slate-400 focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15"
                />
              </div>
            )}
          </section>
        )}

        {whatsappNotices && (
          <section className={SECTION_CARD}>
            <label className="flex items-start gap-3 text-body-md text-graphite">
              <input type="checkbox" checked={whatsappOptIn} onChange={(e) => setWhatsappOptIn(e.target.checked)} className="mt-1 h-5 w-5 accent-primary" />
              <span>
                Quero receber avisos deste pedido por WhatsApp
                <span className="block text-body-sm text-text-muted">Opcional. Vale só para este pedido.</span>
              </span>
            </label>
          </section>
        )}

        {cartReminders && (
          <section className={SECTION_CARD}>
            <label className="flex items-start gap-3 text-body-md text-graphite">
              <input type="checkbox" checked={cartConsent} onChange={(e) => setCartConsent(e.target.checked)} className="mt-1 h-5 w-5 accent-primary" />
              <span>
                Se eu não concluir, podem me lembrar uma vez por WhatsApp
                <span className="block text-body-sm text-text-muted">Opcional. Seu telefone é guardado por até 24 horas para isso.</span>
              </span>
            </label>
          </section>
        )}

        <section className={SECTION_CARD}>
          <label className="block text-body-lg font-bold text-graphite" htmlFor="checkoutObservation">
            Observações para o restaurante
          </label>
          <textarea
            id="checkoutObservation"
            value={observation}
            onChange={(e) => setObservation(e.target.value)}
            rows={2}
            placeholder="Ex.: interfone quebrado, deixar na portaria..."
            className="w-full rounded-xl border border-border bg-surface-card px-3 py-2.5 text-body-md text-graphite placeholder:text-slate-400 focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15"
          />
        </section>

        <section className={SECTION_CARD}>
          <h2 className="text-body-lg font-bold text-graphite">Cupom de desconto</h2>
          {couponApplied ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald/30 bg-emerald/10 px-3.5 py-2.5">
              <div>
                <p className="text-sm font-bold text-graphite">{couponApplied.code}</p>
                <p className="text-xs font-semibold text-emerald">
                  {promotionName
                    ? `A promoção ${promotionName} tem desconto maior e será aplicada no lugar do cupom`
                    : discountAmount > 0
                      ? `-${formatCurrencyBRL(discountAmount)} aplicado`
                      : "Sem desconto neste pedido"}
                </p>
              </div>
              <button type="button" onClick={handleRemoveCoupon} className="text-xs font-semibold text-red hover:underline">
                Remover
              </button>
            </div>
          ) : (
            <div className="flex gap-2">
              <input
                value={couponInput}
                onChange={(e) => {
                  setCouponInput(e.target.value.toUpperCase());
                  setCouponError(null);
                }}
                placeholder="Código do cupom"
                className="flex-1 rounded-xl border border-border bg-surface-card px-3 py-2.5 text-body-md uppercase text-graphite placeholder:text-slate-400 placeholder:normal-case focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15"
              />
              <button
                type="button"
                disabled={!couponInput.trim() || couponValidating}
                onClick={handleApplyCoupon}
                className="shrink-0 rounded-xl border border-border px-4 text-sm font-bold text-graphite transition-colors hover:bg-surface-subdued disabled:cursor-not-allowed disabled:opacity-50"
              >
                {couponValidating ? "..." : "Aplicar"}
              </button>
            </div>
          )}
          {couponError && <p className="text-xs font-semibold text-red">{couponError}</p>}
          {!couponApplied && promotionName && (
            <p className="rounded-xl bg-emerald/10 px-3.5 py-2 text-xs font-semibold text-emerald">
              Promoção {promotionName} aplicada: -{formatCurrencyBRL(discountAmount)}. Um cupom só substitui se o desconto for maior.
            </p>
          )}
        </section>

        {loyaltyRule && <LoyaltySection slug={slug} rule={loyaltyRule} subtotal={subtotal} onChange={setLoyalty} />}

      </div>

      <aside className="mt-5 lg:sticky lg:top-20 lg:mt-0">
        <section className="space-y-2 rounded-2xl border border-border bg-surface-subdued/60 p-4">
          <h2 className="text-body-lg font-bold text-graphite">Resumo do pedido</h2>
          <div className="space-y-1 text-xs">
            {items.map((item, index) => (
              <div key={item.key} className="flex justify-between gap-2 text-text-muted">
                <span className="truncate">
                  {item.quantity}x {item.name}
                </span>
                <span className="shrink-0 font-semibold text-graphite">
                  {formatCurrencyBRL(quote?.itemSubtotals[index] ?? item.subtotal)}
                </span>
              </div>
            ))}
          </div>
          <div className="space-y-1 border-t border-border pt-2 text-sm">
            <div className="flex justify-between text-text-muted">
              <span>Subtotal</span>
              <span className="font-semibold text-graphite">{formatCurrencyBRL(subtotal)}</span>
            </div>
            {discountAmount > 0 && (
              <div className="flex justify-between text-emerald">
                <span>{promotionName ? `Promoção ${promotionName}` : `Cupom (${couponApplied?.code})`}</span>
                <span className="font-semibold">-{formatCurrencyBRL(discountAmount)}</span>
              </div>
            )}
            {loyaltyDiscount > 0 && (
              <div className="flex justify-between text-emerald">
                <span>Fidelidade</span>
                <span className="font-semibold">-{formatCurrencyBRL(loyaltyDiscount)}</span>
              </div>
            )}
            {estimate && (
              <div className="flex justify-between gap-2 text-text-muted">
                <span>Prazo estimado{estimate.busy ? " (movimento alto)" : ""}</span>
                <span className="shrink-0 font-semibold text-graphite">
                  {estimate.min}–{estimate.max} min
                </span>
              </div>
            )}
            <div className="flex justify-between text-text-muted">
              <span>{isPickup ? "Retirada no local" : "Taxa de entrega"}</span>
              <span className="font-semibold text-graphite">{deliveryFeeLabel}</span>
            </div>
            <div className="flex items-baseline justify-between text-headline-sm text-graphite">
              <span>{feeMissing ? "Total sem a entrega" : "Total"}</span>
              <span>{formatCurrencyBRL(total)}</span>
            </div>
          </div>
        </section>
        <p className="mt-3 text-body-sm text-text-muted">
          {isPickup
            ? "Ao finalizar, seu nome e telefone são enviados ao restaurante para preparar o pedido."
            : "Ao finalizar, seu nome, telefone e endereço são enviados ao restaurante para preparar e entregar o pedido."}{" "}
          Veja a{" "}
          <Link href="/privacidade" target="_blank" className="font-semibold text-primary underline">
            Política de Privacidade
          </Link>
          .
        </p>
      </aside>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-30 flex justify-center border-t border-border bg-surface-card px-3.5 py-3 shadow-[0_-4px_16px_rgba(0,0,0,0.06)]">
        <div className="w-full max-w-3xl space-y-2 lg:max-w-5xl">
          {alreadyPlaced ? (
            <>
              <p role="alert" className="text-center text-body-sm font-semibold text-graphite">
                {`O pedido #${alreadyPlaced.orderNumber} já foi registrado para ${alreadyPlaced.fulfillmentType === "pickup" ? "retirada" : "entrega"} no seu envio anterior, no total de ${formatCurrencyBRL(alreadyPlaced.total)}. O envio de agora não mudou esse pedido nem criou outro. Para alterar, fale com a loja.`}
              </p>
              {storeWhatsapp && (
                <a
                  href={`https://wa.me/55${storeWhatsapp}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-h-11 items-center justify-center text-body-sm font-semibold text-primary underline"
                >
                  Falar com a loja no WhatsApp
                </a>
              )}
              <button
                type="button"
                onClick={() => finishOrder(alreadyPlaced.publicId)}
                className="flex h-12 w-full items-center justify-center rounded-xl bg-primary px-4 text-sm font-bold text-white md:ml-auto md:w-96"
              >
                Ver meu pedido
              </button>
            </>
          ) : (
            <>
              {totalChangedFrom !== null && (
                <p role="alert" className="text-center text-body-sm font-semibold text-graphite">
                  {quote
                    ? `O total mudou de ${formatCurrencyBRL(totalChangedFrom)} para ${formatCurrencyBRL(total)}. Confira e toque em Confirmar pedido.`
                    : "O total mudou. Calculando o novo valor..."}
                </p>
              )}
              {errorMessage && <p className="text-center text-xs font-semibold text-red">{errorMessage}</p>}
              {quoteResult?.status === "error" && (
                <p className="text-center text-xs font-semibold text-red">
                  {quoteResult.message}{" "}
                  <button type="button" onClick={() => setQuoteRefresh((n) => n + 1)} className="min-h-11 underline">
                    Tentar de novo
                  </button>
                </p>
              )}
              {captchaOn && <TurnstileWidget action="pedido" resetKey={captchaAttempt} onToken={setCaptchaToken} />}
              <button
                type="button"
                disabled={!canSubmit}
                onClick={handleSubmit}
                className="flex h-12 w-full items-center justify-center rounded-xl bg-primary md:ml-auto md:w-96 px-4 text-sm font-bold text-white shadow-[0_8px_20px_-4px_rgba(171,47,0,0.35)] transition-all hover:bg-primary-container disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loading
                  ? "Enviando pedido..."
                  : captchaOn && !captchaToken
                    ? "Verificando segurança..."
                    : quoteResult === null
                      ? "Calculando total..."
                      : `${totalChangedFrom !== null ? "Confirmar" : "Finalizar"} pedido · ${formatCurrencyBRL(total)}${feeMissing ? " + entrega" : ""}`}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
