"use client";

import { useEffect, useState } from "react";
import { Smartphone, X } from "lucide-react";

type InstallPromptEvent = Event & { prompt: () => Promise<void> };
type Platform = "android" | "ios";

/**
 * Convite discreto para pôr na tela inicial. Só em celular, some se o app já está instalado e, depois de
 * fechado, não volta neste aparelho.
 */
export function InstallHint({ storageKey, appName }: { storageKey: string; appName: string }) {
  const [platform, setPlatform] = useState<Platform | null>(null);
  const [installer, setInstaller] = useState<InstallPromptEvent | null>(null);
  const key = `menunext-install-${storageKey}`;

  useEffect(() => {
    try {
      if (window.localStorage.getItem(key)) return;
    } catch {
      // sem armazenamento: o convite só não é lembrado.
    }
    if (window.matchMedia("(display-mode: standalone)").matches) return;
    const ua = window.navigator.userAgent;
    const detected: Platform | null = /iPhone|iPad|iPod/.test(ua) ? "ios" : /Android/.test(ua) ? "android" : null;
    if (!detected) return;
    // Só existe no navegador: decidir no primeiro render divergiria do servidor.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPlatform(detected);

    const onPrompt = (event: Event) => {
      event.preventDefault();
      setInstaller(event as InstallPromptEvent);
    };
    const onInstalled = () => setPlatform(null);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [key]);

  if (!platform) return null;

  function dismiss() {
    setPlatform(null);
    try {
      window.localStorage.setItem(key, "1");
    } catch {}
  }

  return (
    <aside className="mx-3.5 my-3 flex items-start gap-3 rounded-2xl border border-border bg-surface-subdued px-3.5 py-3">
      <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
      <div className="min-w-0 flex-1 text-body-sm text-graphite">
        <p className="font-semibold">Deixe {appName} na tela do celular</p>
        {installer ? (
          <button type="button" onClick={() => void installer.prompt().then(dismiss)} className="mt-1.5 rounded-lg bg-primary px-3 py-1.5 text-label-md text-white">
            Instalar
          </button>
        ) : (
          <p className="text-text-muted">
            {platform === "ios"
              ? "No iPhone: toque em Compartilhar e depois em “Adicionar à Tela de Início”."
              : "No Android: abra o menu ⋮ do navegador e toque em “Adicionar à tela inicial”."}
          </p>
        )}
      </div>
      <button type="button" onClick={dismiss} aria-label="Dispensar" className="shrink-0 rounded-lg p-1 text-text-muted hover:text-graphite">
        <X className="h-4 w-4" aria-hidden />
      </button>
    </aside>
  );
}
