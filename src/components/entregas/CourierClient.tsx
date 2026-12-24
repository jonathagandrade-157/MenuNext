"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { MapPin, Phone } from "lucide-react";
import { courierAdvanceAction } from "@/lib/actions/courierLink";
import { PAYMENT_METHOD_LABELS } from "@/lib/checkout";
import { courierNextAction, mapsLink, type CourierDelivery } from "@/lib/courier";
import { formatCurrencyBRL } from "@/lib/store";

const REFRESH_MS = 30_000;

export function CourierClient({ token, deliveries }: { token: string; deliveries: CourierDelivery[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const id = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(id);
  }, [router]);

  function advance(delivery: CourierDelivery) {
    if (delivery.status === "out_for_delivery" && !window.confirm(`Confirmar a entrega do pedido #${delivery.orderNumber}?`)) return;
    setBusyId(delivery.orderId);
    startTransition(async () => {
      setError(null);
      const result = await courierAdvanceAction(token, delivery.orderId, delivery.status);
      if (!result.ok) setError(result.error);
      router.refresh();
    });
  }

  return (
    <div className="space-y-3">
      {error && <p role="alert" className="rounded-xl bg-red/10 px-3.5 py-2.5 text-body-md font-semibold text-red">{error}</p>}
      {deliveries.map((d) => {
        const action = courierNextAction(d.status);
        return (
          <article key={d.orderId} className="space-y-2.5 rounded-2xl border border-border bg-surface-card p-4 shadow-card">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-headline-sm font-extrabold text-primary">#{d.orderNumber}</h2>
              <span className="text-label-md text-text-muted">{d.status === "out_for_delivery" ? "A caminho" : d.status === "ready" ? "Pronto" : "Em preparo"}</span>
            </div>
            <p className="text-body-lg font-bold text-graphite">{d.customerName}</p>
            <p className="text-body-md text-graphite">{d.address}</p>
            {d.reference && <p className="text-body-sm text-text-muted">Ref.: {d.reference}</p>}
            {d.observation && <p className="text-body-sm italic text-text-muted">&ldquo;{d.observation}&rdquo;</p>}
            <div className="grid grid-cols-2 gap-2">
              <a href={mapsLink(d.address)} target="_blank" rel="noreferrer" className="flex h-11 items-center justify-center gap-2 rounded-xl border border-border text-label-lg text-graphite">
                <MapPin className="h-4 w-4" aria-hidden /> Mapa
              </a>
              <a href={`tel:${d.customerPhone.replace(/[^\d+]/g, "")}`} className="flex h-11 items-center justify-center gap-2 rounded-xl border border-border text-label-lg text-graphite">
                <Phone className="h-4 w-4" aria-hidden /> Ligar
              </a>
            </div>
            <p className="rounded-xl bg-surface-subdued px-3.5 py-2.5 text-body-md text-graphite">
              {PAYMENT_METHOD_LABELS[d.paymentMethod as keyof typeof PAYMENT_METHOD_LABELS] ?? d.paymentMethod}: <strong>{formatCurrencyBRL(d.total)}</strong>
              {d.paymentMethod === "cash" && d.changeFor !== null ? ` — troco para ${formatCurrencyBRL(d.changeFor)}` : ""}
            </p>
            {action && (
              <button
                type="button"
                disabled={pending && busyId === d.orderId}
                onClick={() => advance(d)}
                className="flex h-12 w-full items-center justify-center rounded-xl bg-primary text-sm font-bold text-white disabled:opacity-50"
              >
                {pending && busyId === d.orderId ? "Salvando..." : action}
              </button>
            )}
          </article>
        );
      })}
    </div>
  );
}
