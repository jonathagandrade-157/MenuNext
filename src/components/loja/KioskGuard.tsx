"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useBag } from "@/contexts/BagContext";
import { hasPendingSend } from "@/lib/idempotencyStorage";
import { KIOSK_IDLE_MS, KIOSK_WARNING_MS, resetKiosk } from "./kioskSession";
import { useTableContext } from "./tableContext";

/**
 * Modo totem (JON-213): letras e botões maiores, sem links para fora, e volta ao início por inatividade sem deixar
 * sacola ou nome para o próximo cliente. Não faz nada em celular comum.
 */
export function KioskGuard({ slug }: { slug: string }) {
  const kiosk = useTableContext(slug)?.kiosk === true;
  const pathname = usePathname();
  const { items, clearBag } = useBag();
  const [warning, setWarning] = useState(false);
  const lastTouch = useRef(0);
  // Há algo de um cliente na tela? Na vitrine vazia não há o que apagar.
  const dirty = items.length > 0 || pathname !== `/loja/${slug}`;

  const reset = useCallback(() => {
    clearBag();
    resetKiosk(slug);
  }, [clearBag, slug]);

  useEffect(() => {
    if (!kiosk) return;
    document.documentElement.dataset.kiosk = "1";
    // Página restaurada pelo "voltar" do navegador pode trazer o formulário do cliente anterior: recarrega.
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", onPageShow);
    return () => {
      delete document.documentElement.dataset.kiosk;
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [kiosk]);

  // Pedido já feito e endereço de entrega não fazem sentido no totem.
  useEffect(() => {
    if (kiosk && /\/(pedido|agendar)(\/|$)/.test(pathname)) resetKiosk(slug);
  }, [kiosk, pathname, slug]);

  useEffect(() => {
    // Sacola vazia na vitrine ainda pode ter um envio sem confirmação: a chave dele não pode passar ao próximo.
    if (!kiosk || !(dirty || hasPendingSend(slug))) return;
    lastTouch.current = Date.now();
    const touch = () => {
      lastTouch.current = Date.now();
      setWarning(false);
    };
    const events = ["pointerdown", "keydown", "scroll", "input"] as const;
    for (const name of events) window.addEventListener(name, touch, { capture: true, passive: true });
    const timer = setInterval(() => {
      const idle = Date.now() - lastTouch.current;
      if (idle >= KIOSK_IDLE_MS) reset();
      else setWarning(idle >= KIOSK_IDLE_MS - KIOSK_WARNING_MS);
    }, 1000);
    return () => {
      for (const name of events) window.removeEventListener(name, touch, { capture: true });
      clearInterval(timer);
      setWarning(false);
    };
  }, [kiosk, dirty, reset, slug]);

  if (!kiosk || !warning) return null;
  return (
    <div role="alertdialog" aria-label="Ainda está aí?" className="fixed inset-0 z-50 flex items-center justify-center bg-graphite/60 px-6">
      <div className="w-full max-w-sm space-y-4 rounded-2xl bg-surface-card p-6 text-center">
        <p className="text-headline-md text-graphite">Ainda está aí?</p>
        <p className="text-body-md text-text-muted">O pedido será apagado em alguns segundos.</p>
        <button type="button" onClick={() => setWarning(false)} className="h-14 w-full rounded-xl bg-primary text-base font-bold text-white">
          Continuar pedindo
        </button>
        <button type="button" onClick={reset} className="h-12 w-full text-base font-bold text-text-muted underline">
          Começar de novo
        </button>
      </div>
    </div>
  );
}
