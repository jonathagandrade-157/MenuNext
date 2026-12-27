"use client";

import { useState, useTransition } from "react";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { toggleRestaurantStatusAction } from "@/lib/actions/configuracoes";

/**
 * Toggle de pausar/reabrir a loja (JON-24) — mesmo padrão de estado local +
 * chamada direta da action (sem useActionState) usado por
 * toggleProductAvailableAction/ProdutosClient: a UI já sabe o resultado
 * (ok/erro) sem depender do timing do refresh automático do Next após a
 * Server Action.
 */
export function StoreStatusCard({
  initialStatus,
  outsideHours,
  canSchedule,
}: {
  initialStatus: "active" | "paused";
  outsideHours: boolean;
  canSchedule: boolean;
}) {
  const [status, setStatus] = useState(initialStatus);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const isActive = status === "active";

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
    <Card className="space-y-4 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-body-lg font-bold uppercase tracking-wide text-text-muted">Status da loja</h2>
          <p className="mt-1 text-body-md text-text-muted">
            {isActive
              ? outsideHours
                ? canSchedule
                  ? "Fora do horário de funcionamento: o cliente vê o cardápio e só consegue agendar o pedido. Ajuste em Horários."
                  : "Fora do horário de funcionamento: o cliente vê o cardápio, mas não consegue pedir. Ajuste em Horários."
                : "Sua loja está aberta e recebendo novos pedidos normalmente."
              : "Sua loja está pausada — o cardápio continua visível para os clientes, mas o checkout fica bloqueado para novos pedidos até você reabrir."}
          </p>
        </div>
        <Badge tone={!isActive ? "neutral" : outsideHours ? "warning" : "success"} pulse={isActive && !outsideHours}>
          {!isActive ? "Loja Pausada" : outsideHours ? "Fechada agora" : "Loja Aberta"}
        </Badge>
      </div>

      {error && (
        <div className="rounded-lg border border-red/20 bg-red/10 px-3 py-2 text-body-md font-medium text-red">{error}</div>
      )}

      <button
        type="button"
        onClick={handleToggle}
        disabled={isPending}
        className={
          isActive
            ? "h-11 rounded-xl border border-red/30 px-5 text-body-md font-bold text-red transition-all hover:bg-red/5 disabled:cursor-not-allowed disabled:opacity-50"
            : "h-11 rounded-xl bg-primary px-5 text-body-md font-bold text-white transition-all hover:bg-primary-container disabled:cursor-not-allowed disabled:opacity-50"
        }
      >
        {isPending ? "Atualizando..." : isActive ? "Pausar loja" : "Reabrir loja"}
      </button>
    </Card>
  );
}
