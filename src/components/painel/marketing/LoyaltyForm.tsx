"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { saveLoyaltyAction } from "@/lib/actions/loyalty";
import type { LoyaltySettings } from "@/lib/loyalty";

const FIELD = "w-full rounded-xl border border-border bg-surface-card px-3 py-2.5 text-body-md text-graphite focus:border-primary focus:outline-none";

export function LoyaltyForm({ initial }: { initial: LoyaltySettings }) {
  const [s, setS] = useState(initial);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const set = <K extends keyof LoyaltySettings>(key: K, value: LoyaltySettings[K]) => {
    setS((prev) => ({ ...prev, [key]: value }));
    setMessage(null);
  };

  function number(id: string, label: string, key: "ordersRequired" | "rewardValue" | "minOrderValue", step: string) {
    return (
      <label className="block text-label-md text-graphite" htmlFor={id}>
        {label}
        <input id={id} type="number" step={step} value={Number.isNaN(s[key]) ? "" : s[key]} onChange={(e) => set(key, e.target.valueAsNumber)} className={`${FIELD} mt-1`} />
      </label>
    );
  }

  return (
    <Card className="space-y-4 p-5">
      <div>
        <h2 className="text-body-lg font-bold text-graphite">Fidelidade</h2>
        <p className="text-body-sm text-text-muted">
          A cada tantos pedidos concluídos pela entrega do site, o cliente ganha um desconto, que soma com promoção ou cupom. A contagem fica no aparelho dele, sem cadastro.
        </p>
      </div>
      <label className="flex items-center gap-2 text-body-md font-bold text-graphite">
        <input type="checkbox" checked={s.enabled} onChange={(e) => set("enabled", e.target.checked)} className="h-5 w-5 accent-[var(--color-primary)]" />
        Ligar fidelidade
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        {number("loyaltyOrders", "Pedidos para ganhar", "ordersRequired", "1")}
        {number("loyaltyReward", "Desconto (R$)", "rewardValue", "0.01")}
        {number("loyaltyMin", "Pedido mínimo para usar (R$)", "minOrderValue", "0.01")}
      </div>
      {message && <p role="status" className={`text-body-sm font-semibold ${message.ok ? "text-emerald" : "text-red"}`}>{message.text}</p>}
      <Button
        type="button"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const result = await saveLoyaltyAction(s);
            setMessage(result.ok ? { ok: true, text: "Fidelidade salva." } : { ok: false, text: result.error });
          })
        }
      >
        {pending ? "Salvando..." : "Salvar fidelidade"}
      </Button>
    </Card>
  );
}
