"use client";

import { TableCheckoutClient } from "./TableCheckoutClient";
import { useTableContext } from "./tableContext";

/** Quem chegou pelo QR da mesa finaliza sem endereço; os demais seguem o checkout de entrega (`children`). */
export function CheckoutSwitch({ slug, storeOpen, storeWhatsapp, children }: { slug: string; storeOpen: boolean; storeWhatsapp?: string | null; children: React.ReactNode }) {
  const table = useTableContext(slug);
  if (table === undefined) return null;
  if (table && storeOpen) return <TableCheckoutClient slug={slug} table={table} storeWhatsapp={storeWhatsapp} />;
  // O totem nunca cai no checkout de entrega (que pede endereço e telefone).
  if (table?.kiosk) {
    return <p className="px-6 py-24 text-center text-headline-sm text-graphite">A loja não está aceitando pedidos agora. Fale no balcão.</p>;
  }
  return <>{children}</>;
}
