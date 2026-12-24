"use client";

import { useMemo, useSyncExternalStore } from "react";
import { parseTableContext, type TableContext } from "@/lib/tables";

const key = (slug: string) => `menunext-mesa-${slug}`;
const CHANGED = "menunext-mesa";

export function saveTableContext(slug: string, code: string, label: string, kiosk = false): void {
  try {
    window.localStorage.setItem(key(slug), JSON.stringify({ code, label, at: Date.now(), ...(kiosk ? { kiosk } : {}) }));
  } catch {
    // sem armazenamento (modo privado): o cliente segue pelo pedido normal
  }
  window.dispatchEvent(new Event(CHANGED));
}

export function clearTableContext(slug: string): void {
  try {
    window.localStorage.removeItem(key(slug));
  } catch {
    // idem
  }
  window.dispatchEvent(new Event(CHANGED));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** `undefined` enquanto a página ainda não leu o celular; `null` fora de mesa. */
export function useTableContext(slug: string): TableContext | null | undefined {
  const raw = useSyncExternalStore<string | null | undefined>(
    subscribe,
    () => {
      try {
        return window.localStorage.getItem(key(slug));
      } catch {
        return null;
      }
    },
    () => undefined
  );
  return useMemo(() => (raw === undefined ? undefined : parseTableContext(raw)), [raw]);
}
