/** JON-203: app instalável. Sem service worker de propósito: nada de pedido, painel ou dado pessoal fica em cache. */
import type { MetadataRoute } from "next";

export const DEFAULT_THEME_COLOR = "#ab2f00";
export const STORE_ICON_VARIANTS = ["180", "192", "512", "maskable"] as const;
export type StoreIconVariant = (typeof STORE_ICON_VARIANTS)[number];

export function isStoreIconVariant(value: string): value is StoreIconVariant {
  return (STORE_ICON_VARIANTS as readonly string[]).includes(value);
}

export function buildStoreManifest(store: { name: string; slug: string; themeColor: string | null }): MetadataRoute.Manifest {
  const start = `/loja/${store.slug}`;
  const icon = (variant: StoreIconVariant, size: number, purpose: "any" | "maskable") => ({
    src: `${start}/icone/${variant}`,
    sizes: `${size}x${size}`,
    type: "image/png",
    purpose,
  });
  return {
    id: start,
    name: store.name,
    short_name: store.name,
    lang: "pt-BR",
    start_url: start,
    scope: start,
    display: "standalone",
    background_color: "#ffffff",
    theme_color: store.themeColor || DEFAULT_THEME_COLOR,
    icons: [icon("192", 192, "any"), icon("512", 512, "any"), icon("maskable", 512, "maskable")],
  };
}

export const PANEL_MANIFEST: MetadataRoute.Manifest = {
  id: "/painel",
  name: "MenuNext — Painel do lojista",
  short_name: "Painel",
  lang: "pt-BR",
  start_url: "/painel",
  scope: "/painel",
  display: "standalone",
  background_color: "#ffffff",
  theme_color: DEFAULT_THEME_COLOR,
  icons: [
    { src: "/pwa/painel-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/pwa/painel-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    { src: "/pwa/painel-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
};
