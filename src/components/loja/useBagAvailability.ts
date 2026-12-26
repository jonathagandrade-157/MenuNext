"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { getBagAvailabilityAction } from "@/lib/actions/bagAvailability";
import { trackFunnel } from "@/lib/funnelClient";
import { findBagProblems, type BagAvailability, type BagItem, type BagItemProblem } from "@/lib/bag";

/** Confere a sacola quando os itens mudam, quando o cliente volta para a aba e sempre que `refresh` for chamado. */
export function useBagAvailability(slug: string, items: BagItem[]): { problems: BagItemProblem[]; refresh: () => void } {
  const wanted = useMemo(() => {
    const unique = (ids: string[]) => [...new Set(ids)].sort();
    const addons = items.flatMap((i) => i.selectedAddons);
    return JSON.stringify({
      productIds: unique(items.flatMap((i) => [i.productId, ...(i.flavorIds ?? [])])),
      addonIds: unique(addons.map((a) => a.addonId)),
      groupIds: unique(addons.map((a) => a.groupId)),
    });
  }, [items]);
  const [availability, setAvailability] = useState<{ wanted: string; value: BagAvailability } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const refresh = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    const ids = JSON.parse(wanted) as { productIds: string[]; addonIds: string[]; groupIds: string[] };
    if (ids.productIds.length === 0) return;
    let cancelled = false;
    getBagAvailabilityAction(slug, ids)
      .then((value) => {
        if (!cancelled && value) setAvailability({ wanted, value });
      })
      .catch(() => {
        // Sem rede não há aviso; o pedido continua sendo validado no servidor.
      });
    return () => {
      cancelled = true;
    };
  }, [slug, wanted, attempt]);

  useEffect(() => {
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  // Uma resposta antiga (de outro conjunto de itens) não vale: um item recém-adicionado pareceria esgotado.
  const problems = useMemo(
    () => (availability && availability.wanted === wanted ? findBagProblems(items, availability.value) : []),
    [availability, wanted, items]
  );
  useEffect(() => {
    if (problems.length > 0) trackFunnel(slug, "unavailable");
  }, [slug, problems.length]);

  return { problems, refresh };
}
