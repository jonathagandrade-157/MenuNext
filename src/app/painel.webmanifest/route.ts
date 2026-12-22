import { PANEL_MANIFEST } from "@/lib/pwa";

// Fora de /painel de propósito: o navegador busca o manifesto sem cookies e o proxy mandaria para o login.
export function GET() {
  return Response.json(PANEL_MANIFEST, { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "public, max-age=3600" } });
}
