"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ErrorState } from "@/components/ui/States";
import { setRestaurantFeatureAction } from "@/lib/actions/master";
import { initialRestaurantFeatureState } from "@/lib/form-state";
import { formatDateTimeBR } from "@/lib/masterRestaurants";
import type { RestaurantFeatureState } from "@/lib/restaurantFeatures";

function ToggleButton({ enabled, label }: { enabled: boolean; label: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant={enabled ? "secondary" : "primary"} loading={pending} disabled={pending} aria-label={`${enabled ? "Desligar" : "Ligar"} ${label}`}>
      {enabled ? "Desligar" : "Ligar"}
    </Button>
  );
}

function FeatureRow({ restaurantId, item }: { restaurantId: string; item: RestaurantFeatureState }) {
  const [state, formAction] = useActionState(setRestaurantFeatureAction, initialRestaurantFeatureState);

  return (
    <li className="space-y-2 rounded-xl bg-surface-subdued p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-body-md font-bold text-graphite">
            {item.label}
            <Badge tone={item.enabled ? "success" : "neutral"}>{item.enabled ? "Ligado" : "Desligado"}</Badge>
          </p>
          <p className="mt-1 text-body-sm text-text-muted">{item.description}</p>
          {item.updatedAt && (
            <p className="mt-1 text-body-sm text-text-muted">
              Alterado por {item.updatedByName} em {formatDateTimeBR(item.updatedAt)}.
            </p>
          )}
          {!item.generalOn && (
            <p className="mt-1 text-body-sm text-text-muted [overflow-wrap:anywhere]">
              A chave geral ({item.variable}) está desligada: nada é enviado, mesmo com a loja ligada.
            </p>
          )}
        </div>
        <form action={formAction} className="shrink-0">
          <input type="hidden" name="restaurantId" value={restaurantId} />
          <input type="hidden" name="feature" value={item.feature} />
          <input type="hidden" name="enabled" value={item.enabled ? "0" : "1"} />
          <ToggleButton enabled={item.enabled} label={item.label} />
        </form>
      </div>
      {state.status === "error" && <ErrorState message={state.message ?? "Não foi possível alterar o recurso."} />}
    </li>
  );
}

/** JON-225: liga e desliga recursos do piloto para uma loja. Só o administrador da plataforma chega aqui. */
export function RestaurantFeaturesCard({ restaurantId, features }: { restaurantId: string; features: RestaurantFeatureState[] }) {
  return (
    <Card className="space-y-4 p-6">
      <div>
        <h2 className="text-body-lg font-bold uppercase tracking-wide text-text-muted">Recursos do piloto</h2>
        <p className="mt-1 text-body-md text-text-muted">Valem só para esta loja. Desligar descarta o que estava na fila.</p>
      </div>
      <ul className="space-y-3">
        {features.map((item) => (
          <FeatureRow key={item.feature} restaurantId={restaurantId} item={item} />
        ))}
      </ul>
    </Card>
  );
}
