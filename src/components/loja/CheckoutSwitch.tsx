"use client";

import { TableCheckoutClient } from "./TableCheckoutClient";
import { useTableContext } from "./tableContext";

/** Quem chegou pelo QR da mesa finaliza sem endereço; os demais seguem o checkout de entrega (`children`). */
export function CheckoutSwitch({ slug, storeOpen, children }: { slug: string; storeOpen: boolean; children: React.ReactNode }) {
  const table = useTableContext(slug);
  if (table === undefined) return null;
  if (table && storeOpen) return <TableCheckoutClient slug={slug} table={table} />;
  return <>{children}</>;
}
