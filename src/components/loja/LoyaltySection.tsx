"use client";

import { useEffect, useState } from "react";
import { loyaltyStatusAction } from "@/lib/actions/loyaltyStatus";
import { isLoyaltyToken, loyaltyStorageKey, type LoyaltyStatus } from "@/lib/loyalty";
import { formatCurrencyBRL } from "@/lib/store";

export type LoyaltyChoice = { token: string | null; status: LoyaltyStatus | null; redeem: boolean };

const read = (slug: string): string | null => {
  try {
    const value = window.localStorage.getItem(loyaltyStorageKey(slug));
    return isLoyaltyToken(value) ? value : null;
  } catch {
    return null;
  }
};

/** Cartão fidelidade deste aparelho. Só participa quem marcar; o código fica no navegador. */
export function LoyaltySection({
  slug,
  rule,
  subtotal,
  onChange,
}: {
  slug: string;
  rule: LoyaltyStatus;
  subtotal: number;
  onChange: (choice: LoyaltyChoice) => void;
}) {
  const [token, setToken] = useState<string | null>(null);
  const [status, setStatus] = useState<LoyaltyStatus | null>(null);
  const [redeem, setRedeem] = useState(false);

  useEffect(() => {
    const saved = read(slug);
    if (!saved) return;
    let cancelled = false;
    void loyaltyStatusAction(slug, saved).then((result) => {
      if (cancelled) return;
      setToken(saved);
      setStatus(result);
    });
    return () => {
      cancelled = true;
    };
  }, [slug]);

  useEffect(() => {
    onChange({ token, status, redeem });
  }, [token, status, redeem, onChange]);

  function join(on: boolean) {
    setRedeem(false);
    try {
      if (!on) {
        window.localStorage.removeItem(loyaltyStorageKey(slug));
        setToken(null);
        setStatus(null);
        return;
      }
      const created = crypto.randomUUID();
      window.localStorage.setItem(loyaltyStorageKey(slug), created);
      setToken(created);
    } catch {
      // Sem armazenamento no navegador não há onde guardar a contagem: fica de fora.
    }
  }

  const available = status?.available ?? 0;
  const belowMinimum = subtotal < rule.minOrderValue;

  return (
    <section className="space-y-2 rounded-2xl border border-border bg-surface-card p-4 shadow-card">
      <h2 className="text-body-lg font-bold text-graphite">Fidelidade</h2>
      <p className="text-body-sm text-text-muted">
        A cada {rule.ordersRequired} pedidos concluídos, {formatCurrencyBRL(rule.rewardValue)} de desconto.
      </p>
      <label className="flex items-center gap-2 text-body-md text-graphite">
        <input type="checkbox" checked={token !== null} onChange={(e) => join(e.target.checked)} className="h-5 w-5 accent-[var(--color-primary)]" />
        Contar meus pedidos neste aparelho
      </label>
      {token !== null && available < 1 && (
        <p className="text-body-sm font-semibold text-graphite">
          {status?.stamps ?? 0} de {rule.ordersRequired} pedidos concluídos.
        </p>
      )}
      {available > 0 && (
        <label className="flex items-center gap-2 rounded-xl bg-emerald/10 px-3.5 py-2.5 text-body-md font-bold text-graphite">
          <input type="checkbox" checked={redeem && !belowMinimum} disabled={belowMinimum} onChange={(e) => setRedeem(e.target.checked)} className="h-5 w-5 accent-[var(--color-primary)]" />
          Usar meu desconto de {formatCurrencyBRL(rule.rewardValue)}
          {belowMinimum ? ` (pedido a partir de ${formatCurrencyBRL(rule.minOrderValue)})` : ""}
        </label>
      )}
      <p className="text-label-sm font-normal text-text-muted">Se limpar os dados do navegador ou trocar de aparelho, a contagem recomeça.</p>
    </section>
  );
}
