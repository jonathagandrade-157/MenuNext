"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { saveSchedulingAction } from "@/lib/actions/scheduling";
import { SLOT_MINUTES_OPTIONS, type SchedulingSettings } from "@/lib/scheduling";

const FIELD = "w-full rounded-xl border border-border bg-surface-card px-3 py-2.5 text-body-md text-graphite focus:border-primary focus:outline-none";

export function ScheduleSettingsForm({ initial, pickupEnabled }: { initial: SchedulingSettings; pickupEnabled: boolean }) {
  const [s, setS] = useState(initial);
  const [newDate, setNewDate] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const set = <K extends keyof SchedulingSettings>(key: K, value: SchedulingSettings[K]) => {
    setS((prev) => ({ ...prev, [key]: value }));
    setMessage(null);
  };

  function number(id: string, label: string, key: "capacity" | "minNoticeMinutes" | "maxDaysAhead" | "kitchenLeadMinutes") {
    return (
      <label className="block text-label-md text-graphite" htmlFor={id}>
        {label}
        <input id={id} type="number" value={Number.isNaN(s[key]) ? "" : s[key]} onChange={(e) => set(key, e.target.valueAsNumber)} className={`${FIELD} mt-1`} />
      </label>
    );
  }

  return (
    <Card className="space-y-4 p-5">
      <div>
        <h2 className="text-body-lg font-bold text-graphite">Retirada agendada</h2>
        <p className="text-body-sm text-text-muted">O cliente escolhe o horário para retirar, mesmo com a loja fechada. O pagamento é na retirada.</p>
      </div>
      {!pickupEnabled && (
        <p className="rounded-xl bg-amber/10 px-3.5 py-2.5 text-body-sm font-semibold text-amber-ink">
          Para ativar, ligue antes a retirada no local no menu Delivery.
        </p>
      )}
      <label className="flex items-center gap-2 text-body-md font-bold text-graphite">
        <input type="checkbox" checked={s.enabled} disabled={!pickupEnabled && !s.enabled} onChange={(e) => set("enabled", e.target.checked)} className="h-5 w-5 accent-[var(--color-primary)]" />
        Aceitar retirada agendada
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-label-md text-graphite" htmlFor="slotMinutes">
          Tamanho da janela
          <select id="slotMinutes" value={s.slotMinutes} onChange={(e) => set("slotMinutes", Number(e.target.value))} className={`${FIELD} mt-1`}>
            {SLOT_MINUTES_OPTIONS.map((m) => (
              <option key={m} value={m}>
                {m} minutos
              </option>
            ))}
          </select>
        </label>
        {number("capacity", "Pedidos por janela", "capacity")}
        {number("minNotice", "Antecedência mínima (minutos)", "minNoticeMinutes")}
        {number("maxDays", "Até quantos dias à frente", "maxDaysAhead")}
        {number("kitchenLead", "Mandar para a cozinha (minutos antes)", "kitchenLeadMinutes")}
      </div>
      <div>
        <p className="text-label-md text-graphite">Dias sem agendamento (feriados)</p>
        <div className="mt-1 flex max-w-sm gap-2">
          <input type="date" aria-label="Dia sem agendamento" value={newDate} onChange={(e) => setNewDate(e.target.value)} className={FIELD} />
          <Button
            type="button"
            variant="secondary"
            disabled={!newDate || s.closedDates.includes(newDate)}
            onClick={() => {
              set("closedDates", [...s.closedDates, newDate].sort());
              setNewDate("");
            }}
          >
            Incluir
          </Button>
        </div>
        <ul className="mt-2 flex flex-wrap gap-2">
          {s.closedDates.map((date) => (
            <li key={date}>
              <button
                type="button"
                onClick={() => set("closedDates", s.closedDates.filter((d) => d !== date))}
                aria-label={`Remover ${date.split("-").reverse().join("/")}`}
                className="rounded-full border border-border px-3 py-1 text-body-sm text-graphite"
              >
                {date.split("-").reverse().join("/")} ✕
              </button>
            </li>
          ))}
        </ul>
      </div>
      {message && <p role="status" className={`text-body-sm font-semibold ${message.ok ? "text-emerald" : "text-red"}`}>{message.text}</p>}
      <Button
        type="button"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const result = await saveSchedulingAction(s);
            setMessage(result.ok ? { ok: true, text: "Agendamento salvo." } : { ok: false, text: result.error });
          })
        }
      >
        {pending ? "Salvando..." : "Salvar agendamento"}
      </Button>
    </Card>
  );
}
