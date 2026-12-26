import { HALF_RULE_TEXT, type HalfOptions } from "@/lib/halfAndHalf";
import { formatCurrencyBRL } from "@/lib/store";

/** JON-204: escolha dos outros sabores. Fica recolhido: quem quer a pizza inteira não precisa rolar a lista. */
export function StoreFlavorSelector({
  half,
  productName,
  price,
  hasAddons,
  selectedIds,
  onChange,
}: {
  half: HalfOptions;
  productName: string;
  price: number;
  /** Este produto tem adicionais: eles seguem o primeiro sabor e valem para a pizza inteira. */
  hasAddons: boolean;
  selectedIds: string[];
  onChange: (ids: string[]) => void;
}) {
  const limit = half.maxFlavors - 1;
  const full = selectedIds.length >= limit;

  return (
    <div className="space-y-2">
      <details className="rounded-xl border border-border bg-surface-card">
        <summary className="cursor-pointer px-3.5 py-3 text-sm font-bold text-graphite">
          Dividir com outro sabor (até {half.maxFlavors})
          <span className="mt-0.5 block text-xs font-normal text-text-muted">{HALF_RULE_TEXT[half.priceRule]}</span>
        </summary>
        <fieldset className="border-t border-border px-3.5 py-3">
          <legend className="sr-only">Sabores para dividir com {productName}</legend>
          <p className="mb-2 text-xs text-text-muted">
            Escolha {limit === 1 ? "1 sabor" : `até ${limit} sabores`} para dividir com {productName}.
            {hasAddons && ` Os adicionais valem para a pizza inteira e são os de ${productName}.`}
          </p>
          <ul className="divide-y divide-border">
            {half.flavors.map((flavor) => {
              const checked = selectedIds.includes(flavor.id);
              return (
                <li key={flavor.id}>
                  <label className={`flex min-h-11 items-center gap-3 py-2 text-sm text-graphite ${!checked && full ? "opacity-50" : ""}`}>
                    <input
                      type="checkbox"
                      className="h-5 w-5 shrink-0 accent-primary"
                      checked={checked}
                      disabled={!checked && full}
                      onChange={() => onChange(checked ? selectedIds.filter((id) => id !== flavor.id) : [...selectedIds, flavor.id])}
                    />
                    <span className="min-w-0 flex-1 break-words">{flavor.name}</span>
                    <span className="shrink-0 text-xs font-semibold text-text-muted">{formatCurrencyBRL(flavor.price)}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>
      </details>
      {selectedIds.length > 0 && (
        <p className="text-sm font-bold text-graphite" aria-live="polite">
          {selectedIds.length + 1} sabores: {formatCurrencyBRL(price)}
        </p>
      )}
    </div>
  );
}
