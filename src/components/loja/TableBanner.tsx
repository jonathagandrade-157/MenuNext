"use client";

import { UtensilsCrossed } from "lucide-react";
import { clearTableContext, useTableContext } from "./tableContext";

export function TableBanner({ slug }: { slug: string }) {
  const table = useTableContext(slug);
  if (!table) return null;
  return (
    <div className="flex items-center justify-between gap-2 bg-primary/10 px-3.5 py-2 text-body-sm text-graphite md:rounded-t-2xl">
      <span className="flex items-center gap-2 font-semibold">
        <UtensilsCrossed className="h-4 w-4 text-primary" aria-hidden />
        Pedido na mesa {table.label}
      </span>
      <button type="button" onClick={() => clearTableContext(slug)} className="min-h-8 font-bold text-primary underline">
        Sair da mesa
      </button>
    </div>
  );
}
