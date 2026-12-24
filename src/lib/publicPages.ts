import type { MetadataRoute } from "next";

/**
 * O que os buscadores podem ver (JON-228). As lojas públicas ficam liberadas: quem não quer aparecer é tratado na
 * própria página (ver src/app/loja/[slug]/layout.tsx). Isto só orienta buscadores bem-comportados; a proteção real
 * das áreas internas continua no proxy e no banco.
 */
const PRIVATE_PATHS = [
  "/painel",
  "/onboarding",
  "/master",
  "/api/",
  "/auth/",
  "/convite/",
  "/recuperar-senha",
  "/redefinir-senha",
  // Dentro da loja, sacola, checkout e acompanhamento são da compra de uma pessoa.
  "/loja/*/sacola",
  "/loja/*/checkout",
  "/loja/*/pedido",
  "/loja/*/agendar",
  // QR da mesa e link do entregador: o endereço é o próprio segredo.
  "/loja/*/mesa",
  "/loja/*/totem",
  "/loja/*/lembrete",
  "/entregas/",
];

const INDEXED_PATHS = ["/", "/termos", "/privacidade"];

export function buildRobots(origin: string): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: PRIVATE_PATHS },
    sitemap: `${origin}/sitemap.xml`,
  };
}

export function buildSitemap(origin: string): MetadataRoute.Sitemap {
  return INDEXED_PATHS.map((path) => ({ url: `${origin}${path}` }));
}
