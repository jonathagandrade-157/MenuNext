"use client";

import { useState } from "react";
import { CirclePause } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { toggleAddonAvailableAction } from "@/lib/actions/addons";
import { toggleProductAvailableAction } from "@/lib/actions/products";
import { listShiftItemsAction, type ShiftItem } from "@/lib/actions/soldOut";

type Kind = "products" | "addons";
const SECTIONS: { kind: Kind; title: string }[] = [
  { kind: "products", title: "Produtos" },
  { kind: "addons", title: "Adicionais" },
];
const TOGGLE = { products: toggleProductAvailableAction, addons: toggleAddonAvailableAction };

/** Atalho do turno: pausar (ou voltar a vender) produto e adicional sem sair da tela de pedidos. */
export function SoldOutShortcut() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Record<Kind, ShiftItem[]> | null>(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // Recarrega a cada abertura: outra tela pode ter mudado a disponibilidade.
  async function show() {
    setOpen(true);
    setItems(null);
    setSearch("");
    setError(null);
    const result = await listShiftItemsAction();
    if (result.ok) setItems({ products: result.products, addons: result.addons });
    else setError(result.error);
  }

  async function toggle(kind: Kind, item: ShiftItem) {
    setError(null);
    setBusy(item.id);
    const result = await TOGGLE[kind](item.id, !item.available);
    setBusy(null);
    if (!result.ok) {
      setError(result.error ?? "Não foi possível atualizar. Tente novamente.");
      return;
    }
    setItems((prev) => prev && { ...prev, [kind]: prev[kind].map((i) => (i.id === item.id ? { ...i, available: !item.available } : i)) });
  }

  const term = search.trim().toLocaleLowerCase("pt-BR");

  return (
    <>
      <button
        type="button"
        onClick={() => void show()}
        className="flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-border bg-surface-card px-3 text-label-md text-graphite hover:bg-surface-subdued"
      >
        <CirclePause className="h-4 w-4" aria-hidden />
        Acabou no turno
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Acabou no turno">
        <p className="mb-3 text-body-sm text-text-muted">Item pausado sai da loja e do balcão. Pedidos já feitos não mudam.</p>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar item..."
          aria-label="Buscar item"
          className="h-10 w-full rounded-xl border border-border bg-surface px-3 text-body-md text-graphite focus:border-primary focus:outline-none"
        />
        {error && <p role="alert" className="mt-2 text-body-sm text-red">{error}</p>}
        {!items && !error && <p className="mt-3 text-body-sm text-text-muted">Carregando...</p>}
        {items &&
          SECTIONS.map(({ kind, title }) => {
            const list = items[kind].filter((i) => i.name.toLocaleLowerCase("pt-BR").includes(term));
            if (list.length === 0) return null;
            return (
              <section key={kind} className="mt-4">
                <h3 className="text-label-lg text-graphite">{title}</h3>
                <ul className="mt-1 divide-y divide-border">
                  {list.map((item) => (
                    <li key={item.id} className="flex items-center justify-between gap-3 py-2">
                      <span className="min-w-0">
                        <span className="block text-body-md text-graphite">{item.name}</span>
                        <span className={`block text-body-sm ${item.available ? "text-text-muted" : "text-red"}`}>
                          {item.available ? item.detail ?? "À venda" : "Pausado"}
                        </span>
                      </span>
                      <button
                        type="button"
                        disabled={busy === item.id}
                        onClick={() => void toggle(kind, item)}
                        aria-label={`${item.available ? "Pausar" : "Voltar a vender"} ${item.name}`}
                        className={`shrink-0 rounded-lg border px-3 py-1.5 text-label-md disabled:opacity-50 ${
                          item.available ? "border-border text-graphite hover:bg-surface-subdued" : "border-emerald/40 bg-emerald/10 text-emerald"
                        }`}
                      >
                        {item.available ? "Pausar" : "Voltar a vender"}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        {items && items.products.length + items.addons.length === 0 && (
          <p className="mt-3 text-body-sm text-text-muted">Nenhum produto cadastrado ainda.</p>
        )}
      </Modal>
    </>
  );
}
