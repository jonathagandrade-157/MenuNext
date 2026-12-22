import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildStoreManifest, isStoreIconVariant, PANEL_MANIFEST } from "./pwa";

describe("manifesto do app instalável", () => {
  it("cada loja abre a própria loja, com nome e cor dela", () => {
    const a = buildStoreManifest({ name: "Loja A", slug: "loja-a", themeColor: "#123456" });
    expect(a).toMatchObject({ id: "/loja/loja-a", start_url: "/loja/loja-a", scope: "/loja/loja-a", display: "standalone", theme_color: "#123456" });
    expect(a.icons!.every((icon) => icon.src.startsWith("/loja/loja-a/icone/"))).toBe(true);
    expect(buildStoreManifest({ name: "Loja B", slug: "loja-b", themeColor: null }).id).toBe("/loja/loja-b");
  });

  it("ícones do painel existem no repositório", () => {
    for (const icon of PANEL_MANIFEST.icons!) expect(existsSync(path.join(process.cwd(), "public", icon.src))).toBe(true);
  });

  it("só aceita os tamanhos previstos", () => {
    expect(isStoreIconVariant("192")).toBe(true);
    expect(isStoreIconVariant("4096")).toBe(false);
  });
});
