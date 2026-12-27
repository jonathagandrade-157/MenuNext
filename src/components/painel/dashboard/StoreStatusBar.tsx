"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/Badge";
import { toggleRestaurantStatusAction } from "@/lib/actions/configuracoes";

/**
 * Barra de status do Dashboard (redesign Stitch) — versão compacta do
 * StoreStatusCard (Configurações): mesmo toggle pausar/reabrir (reaproveita
 * toggleRestaurantStatusAction, nenhuma lógica nova), mais a contagem de
 * produtos indisponíveis com link direto para resolver.
 */
export function StoreStatusBar({
  initialStatus,
  unavailableProductCount,
  canToggle,
  outsideHours,
  canSchedule,
}: {
  initialStatus: "active" | "paused";
  unavailableProductCount: number;
  /** Só o OWNER pausa/reabre a loja (P1-02); o STAFF vê o estado. O banco também recusa. */
  canToggle: boolean;
  /** Ativa, mas fora do horário cadastrado: a vitrine não aceita pedido agora. */
  outsideHours: boolean;
  /** Fora do horário, a vitrine oferece agendar. */
  canSchedule: boolean;
}) {
  const [status, setStatus] = useState(initialStatus);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const isActive = status === "active";
  const isOpen = isActive && !outsideHours;
  const closedByHours = isActive && outsideHours;

  function handleToggle() {
    setError(null);
    const nextStatus = isActive ? "paused" : "active";
    startTransition(async () => {
      const result = await toggleRestaurantStatusAction(nextStatus);
      if (!result.ok) {
        setError(result.error ?? "Não foi possível atualizar o status da loja.");
        return;
      }
      setStatus(nextStatus);
    });
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-card px-4 py-3">
        <div className="flex items-center gap-3">
          <Badge tone={isOpen ? "success" : closedByHours ? "warning" : "neutral"} pulse={isOpen}>
            {isOpen ? "Loja Aberta" : closedByHours ? "Fechada agora" : "Loja Pausada"}
          </Badge>
          <p className="text-body-md text-text-muted">
            {isOpen ? (
              "Recebendo pedidos normalmente"
            ) : closedByHours ? (
              <>
                {canSchedule
                  ? "Fora do horário: o cliente vê o cardápio e só consegue agendar o pedido."
                  : "Fora do horário: o cliente vê o cardápio, mas não consegue pedir."}{" "}
                {canToggle && (
                  <Link href="/painel/horarios" className="font-semibold text-primary underline">
                    Ajustar horários
                  </Link>
                )}
              </>
            ) : (
              "Cardápio visível, novos pedidos bloqueados"
            )}
          </p>
        </div>
        {canToggle && (
        <button
          type="button"
          onClick={handleToggle}
          disabled={isPending}
          className={
            isActive
              ? "h-9 rounded-lg border border-red/30 px-4 text-body-md font-bold text-red transition-all hover:bg-red/5 disabled:cursor-not-allowed disabled:opacity-50"
              : "h-9 rounded-lg bg-primary px-4 text-body-md font-bold text-white transition-all hover:bg-primary-container disabled:cursor-not-allowed disabled:opacity-50"
          }
        >
          {isPending ? "Atualizando..." : isActive ? "Pausar pedidos" : "Reabrir loja"}
        </button>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-red/20 bg-red/10 px-3 py-2 text-body-md font-medium text-red">{error}</div>
      )}

      {unavailableProductCount > 0 && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-amber/30 bg-amber/10 px-4 py-2.5 text-body-md">
          <p className="font-medium text-amber-ink">
            {unavailableProductCount} produto{unavailableProductCount > 1 ? "s" : ""} marcado
            {unavailableProductCount > 1 ? "s" : ""} como indisponíve{unavailableProductCount > 1 ? "is" : "l"} no cardápio
          </p>
          <Link href="/painel/produtos" className="shrink-0 font-bold text-amber-ink hover:underline">
            Ajustar
          </Link>
        </div>
      )}
    </div>
  );
}
