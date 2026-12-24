"use client";

import { useEffect, useState, useTransition } from "react";
import { assignCourierAction } from "@/lib/actions/courier";
import { COURIER_NAME_MAX, courierPath } from "@/lib/courier";
import type { OrderWithItems } from "@/lib/orders";
import { createClient } from "@/lib/supabase/client";

const BUTTON = "h-10 shrink-0 rounded-lg px-3 text-label-md font-bold transition-colors disabled:opacity-50";

/** Entregador do pedido: atribuir por nome e mandar o link temporário. */
export function CourierSection({ order }: { order: OrderWithItems }) {
  const [name, setName] = useState(order.courier_name ?? "");
  const [assigned, setAssigned] = useState(order.courier_name ?? null);
  const [token, setToken] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!order.courier_run_id) return;
    let cancelled = false;
    void createClient()
      .from("courier_runs")
      .select("token")
      .eq("id", order.courier_run_id)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled && data) setToken(data.token as string);
      });
    return () => {
      cancelled = true;
    };
  }, [order.courier_run_id]);

  const link = token && typeof window !== "undefined" ? `${window.location.origin}${courierPath(token)}` : null;

  function save(next: string) {
    startTransition(async () => {
      setMessage(null);
      const result = await assignCourierAction(order.id, next);
      if (!result.ok) return setMessage(result.error);
      setToken(result.token);
      setAssigned(result.token ? next.trim() : null);
      if (!result.token) setName("");
    });
  }

  return (
    <div className="mt-3 space-y-2 rounded-xl bg-surface p-3.5">
      <label className="block text-label-md text-graphite" htmlFor="courierName">
        Entregador
      </label>
      <div className="flex gap-2">
        <input
          id="courierName"
          value={name}
          maxLength={COURIER_NAME_MAX}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nome de quem vai entregar"
          className="h-10 min-w-0 flex-1 rounded-lg border border-border bg-surface-card px-3 text-body-md text-graphite focus:border-primary focus:outline-none"
        />
        <button type="button" disabled={pending || !name.trim()} onClick={() => save(name)} className={`${BUTTON} bg-primary text-white`}>
          Atribuir
        </button>
      </div>
      {assigned && link && (
        <div className="space-y-2">
          <p className="text-body-sm text-text-muted">
            Com <strong className="text-graphite">{assigned}</strong>. O link mostra só as entregas em aberto desse entregador.
          </p>
          <p className="break-all text-label-sm font-normal text-text-muted" data-testid="courier-link">
            {link}
          </p>
          <div className="flex flex-wrap gap-2">
            <a
              href={`https://wa.me/?text=${encodeURIComponent(`Suas entregas: ${link}`)}`}
              target="_blank"
              rel="noreferrer"
              className={`${BUTTON} inline-flex items-center bg-emerald/10 text-emerald`}
            >
              Enviar por WhatsApp
            </a>
            <button
              type="button"
              onClick={() => void navigator.clipboard?.writeText(link).then(() => setMessage("Link copiado."))}
              className={`${BUTTON} bg-surface-subdued text-graphite`}
            >
              Copiar link
            </button>
            <button type="button" disabled={pending} onClick={() => save("")} className={`${BUTTON} text-red`}>
              Tirar entregador
            </button>
          </div>
        </div>
      )}
      {message && <p role="status" className="text-body-sm font-semibold text-graphite">{message}</p>}
    </div>
  );
}
