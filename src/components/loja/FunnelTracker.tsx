"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useBag } from "@/contexts/BagContext";
import { trackFunnel } from "@/lib/funnelClient";

/** Visita, sacola e chegada ao checkout. Página de pedido já feito não conta como visita nova. */
export function FunnelTracker({ slug }: { slug: string }) {
  const pathname = usePathname();
  const { items, hydrated } = useBag();
  const hasItems = hydrated && items.length > 0;

  useEffect(() => {
    if (pathname.includes("/pedido/")) return;
    trackFunnel(slug, "visit");
    if (!hasItems) return;
    trackFunnel(slug, "bag");
    if (/\/(checkout|agendar)$/.test(pathname)) trackFunnel(slug, "checkout");
  }, [slug, pathname, hasItems]);

  return null;
}
