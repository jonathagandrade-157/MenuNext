"use client";

import { useActionState, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/Button";
import { ErrorState } from "@/components/ui/States";
import { initialCategoryState, type CategoryActionState } from "@/lib/form-state";
import type { Category } from "@/lib/tenant";
import { STATION_LABELS, STATIONS } from "@/lib/kds";
import { HALF_MAX_FLAVORS, type HalfRule } from "@/lib/halfAndHalf";

function SubmitButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" className="w-full" loading={pending} disabled={pending}>
      {pending ? "Salvando..." : label}
    </Button>
  );
}

const SELECT_CLASS =
  "h-11 w-full rounded-xl border border-border bg-surface-card px-3 text-body-md text-graphite focus:border-primary focus:outline-none";

function HalfFields({ rule }: { rule: HalfRule | null }) {
  const [max, setMax] = useState(rule ? String(rule.max_flavors) : "");
  return (
    <fieldset className="space-y-3">
      <legend className="mb-1.5 text-label-lg text-graphite">Meio a meio</legend>
      <input type="hidden" name="previousHalf" value={rule ? `${rule.max_flavors}:${rule.price_rule}` : ""} />
      <select name="halfMax" aria-label="Sabores por item" value={max} onChange={(e) => setMax(e.target.value)} className={SELECT_CLASS}>
        <option value="">Desligado</option>
        {Array.from({ length: HALF_MAX_FLAVORS - 1 }, (_, i) => i + 2).map((n) => (
          <option key={n} value={n}>
            Até {n} sabores
          </option>
        ))}
      </select>
      {max !== "" && (
        <select name="halfRule" aria-label="Preço do meio a meio" required defaultValue={rule?.price_rule ?? ""} className={SELECT_CLASS}>
          <option value="" disabled>
            Como calcular o preço?
          </option>
          <option value="highest">Preço do sabor mais caro</option>
          <option value="average">Média dos sabores</option>
        </select>
      )}
      <span className="block text-body-sm text-text-muted">
        Os sabores são os produtos desta categoria. Se os tamanhos têm preços diferentes, use uma categoria por tamanho.
      </span>
    </fieldset>
  );
}

/** Formulário de Nova/Editar categoria — mesmo corpo para os dois casos. */
export function CategoryFormFields({
  action,
  category,
  halfRule,
  submitLabel,
  onSuccess,
}: {
  action: (prev: CategoryActionState, formData: FormData) => Promise<CategoryActionState>;
  category?: Category;
  /** `null` = desligado; ausente = a tela não mostra o campo. */
  halfRule?: HalfRule | null;
  submitLabel: string;
  onSuccess: () => void;
}) {
  const [state, formAction] = useActionState(action, initialCategoryState);

  useEffect(() => {
    if (state.status === "success") onSuccess();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.status]);

  return (
    <form action={formAction} className="space-y-4">
      {category && <input type="hidden" name="categoryId" value={category.id} />}

      <label className="block">
        <span className="mb-1.5 block text-label-lg text-graphite">Nome *</span>
        <input
          name="name"
          type="text"
          required
          maxLength={80}
          defaultValue={category?.name}
          placeholder="Ex.: Hambúrgueres"
          className="h-11 w-full rounded-xl border border-border bg-surface-card px-3 text-body-md text-graphite placeholder:text-slate-400 focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15"
        />
      </label>

      <label className="block">
        <span className="mb-1.5 block text-label-lg text-graphite">Descrição</span>
        <textarea
          name="description"
          maxLength={200}
          rows={2}
          defaultValue={category?.description ?? ""}
          placeholder="Ex.: Artesanais, smash burgers e especiais"
          className="w-full rounded-lg border border-border bg-surface-card px-3 py-2 text-body-md text-graphite placeholder:text-slate-400 focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15"
        />
      </label>

      <label className="block">
        <span className="mb-1.5 block text-label-lg text-graphite">Estação na cozinha</span>
        <input type="hidden" name="previousStation" value={category?.station ?? ""} />
        <select
          name="station"
          defaultValue={category?.station ?? ""}
          className="h-11 w-full rounded-xl border border-border bg-surface-card px-3 text-body-md text-graphite focus:border-primary focus:outline-none"
        >
          <option value="">Sem estação</option>
          {STATIONS.map((station) => (
            <option key={station} value={station}>
              {STATION_LABELS[station]}
            </option>
          ))}
        </select>
        <span className="mt-1 block text-body-sm text-text-muted">
          Use só se cozinha e bar trabalham separados. Vale para os próximos pedidos.
        </span>
      </label>

      {halfRule !== undefined && <HalfFields rule={halfRule} />}

      {state.status === "error" && <ErrorState message={state.message ?? "Não foi possível salvar."} />}

      <SubmitButton label={submitLabel} />
    </form>
  );
}
