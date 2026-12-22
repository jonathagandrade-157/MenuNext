"use client";

import { useCallback, useEffect, useState } from "react";
import { Timer } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { getShiftDelayAction, setShiftDelayAction, type ShiftDelayState } from "@/lib/actions/deliveryDelay";
import { DELAY_DURATION_OPTIONS, DELAY_EXTRA_OPTIONS } from "@/lib/deliveryDelay";
import { formatOrderTime } from "@/lib/orders";

const DURATION_LABELS: Record<number, string> = { 30: "30 min", 60: "1 hora", 120: "2 horas" };

/** Pico: soma minutos ao prazo por um período. Volta sozinho ao normal. */
export function DelayShortcut() {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<ShiftDelayState | null>(null);
  const [extra, setExtra] = useState<number>(DELAY_EXTRA_OPTIONS[1]);
  const [duration, setDuration] = useState<number>(DELAY_DURATION_OPTIONS[1]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const result = await getShiftDelayAction();
    if (result.ok) setState(result);
    else setError(result.error);
  }, []);

  // O botão mostra o acréscimo ativo mesmo sem abrir, e acompanha mudanças feitas em outro aparelho.
  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const every = setInterval(() => void load(), 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, [load]);

  async function apply(value: number) {
    setError(null);
    setBusy(true);
    const result = await setShiftDelayAction(value, duration);
    setBusy(false);
    if (result.ok) setState(result);
    else setError(result.error);
  }

  const delay = state?.delay ?? null;
  const hasBase = state?.baseMin != null && state.baseMax != null;
  const option = (selected: boolean) =>
    `flex-1 rounded-lg border px-2 py-2 text-label-md ${selected ? "border-primary bg-primary/10 text-primary" : "border-border text-graphite"}`;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          setError(null);
          void load();
        }}
        className={`flex h-10 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-label-md ${
          delay ? "border-amber/40 bg-amber/10 text-graphite" : "border-border bg-surface-card text-graphite hover:bg-surface-subdued"
        }`}
      >
        <Timer className="h-4 w-4" aria-hidden />
        {delay ? `Prazo +${delay.extraMinutes} min até ${formatOrderTime(delay.expiresAt)}` : "Prazo"}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Prazo no pico">
        {error && <p role="alert" className="mb-2 text-body-sm text-red">{error}</p>}
        {!state ? (
          !error && <p className="text-body-sm text-text-muted">Carregando...</p>
        ) : !hasBase ? (
          <p className="text-body-md text-text-muted">Cadastre o tempo estimado em Entrega para usar o acréscimo.</p>
        ) : (
          <div className="space-y-4">
            <p className="text-body-md text-graphite">
              Cliente vê hoje:{" "}
              <strong>
                {state.baseMin! + (delay?.extraMinutes ?? 0)}–{state.baseMax! + (delay?.extraMinutes ?? 0)} min
              </strong>
              {delay && ` (até ${formatOrderTime(delay.expiresAt)}, depois volta a ${state.baseMin}–${state.baseMax} min)`}
            </p>
            <div>
              <p className="mb-1 text-label-md text-graphite">Somar</p>
              <div className="flex gap-2">
                {DELAY_EXTRA_OPTIONS.map((value) => (
                  <button key={value} type="button" aria-pressed={extra === value} onClick={() => setExtra(value)} className={option(extra === value)}>
                    +{value} min
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="mb-1 text-label-md text-graphite">Por</p>
              <div className="flex gap-2">
                {DELAY_DURATION_OPTIONS.map((value) => (
                  <button key={value} type="button" aria-pressed={duration === value} onClick={() => setDuration(value)} className={option(duration === value)}>
                    {DURATION_LABELS[value]}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void apply(extra)}
              className="h-11 w-full rounded-xl bg-primary text-label-lg text-white disabled:opacity-50"
            >
              Aplicar
            </button>
            {delay && (
              <button type="button" disabled={busy} onClick={() => void apply(0)} className="h-11 w-full rounded-xl border border-border text-label-lg text-graphite disabled:opacity-50">
                Voltar ao normal agora
              </button>
            )}
            <p className="text-body-sm text-text-muted">Vale só para pedidos novos. Os já feitos mantêm o prazo prometido.</p>
          </div>
        )}
      </Modal>
    </>
  );
}
