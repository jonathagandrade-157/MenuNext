import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildRobots, buildSitemap } from "./publicPages";

const ORIGIN = "https://exemplo.com.br";

function disallowed(): string[] {
  const { rules } = buildRobots(ORIGIN);
  return (Array.isArray(rules) ? rules : [rules]).flatMap((rule) => rule.disallow ?? []);
}

/** Mesma regra dos buscadores: prefixo, com * valendo qualquer trecho. */
function isBlocked(path: string): boolean {
  return disallowed().some((rule) => new RegExp(`^${rule.split("*").map((p) => p.replace(/[.?+^$()[\]{}|\\]/g, "\\$&")).join(".*")}`).test(path));
}

describe("robots.txt", () => {
  it("bloqueia áreas internas e páginas da compra de uma pessoa", () => {
    for (const path of ["/painel", "/painel/pedidos", "/master", "/onboarding/passo-1", "/api/webhooks/asaas", "/convite/abc", "/loja/cantina/checkout", "/loja/cantina/sacola", "/loja/cantina/pedido/123", "/entregas/abc", "/loja/cantina/mesa/abc", "/loja/cantina/agendar", "/loja/cantina/totem/abc", "/loja/cantina/lembrete/abc"]) {
      expect(isBlocked(path), path).toBe(true);
    }
  });

  it("libera a página inicial, as lojas e os produtos", () => {
    for (const path of ["/", "/termos", "/privacidade", "/cadastro", "/loja/cantina", "/loja/cantina/produto/1"]) {
      expect(isBlocked(path), path).toBe(false);
    }
  });

  it("toda rota nova em src/app precisa ser classificada como pública ou bloqueada", () => {
    const publicRoutes = ["cadastro", "loja", "privacidade", "termos"];
    const routes = readdirSync(join(process.cwd(), "src/app"), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    const unclassified = routes.filter((name) => !publicRoutes.includes(name) && !isBlocked(`/${name}/`) && !isBlocked(`/${name}`));
    // master-mfa: já coberta pelo prefixo /master.
    expect(unclassified).toEqual([]);
  });

  it("aponta para o sitemap do mesmo endereço", () => {
    expect(buildRobots(ORIGIN).sitemap).toBe(`${ORIGIN}/sitemap.xml`);
  });
});

describe("sitemap.xml", () => {
  it("lista só páginas institucionais liberadas", () => {
    const paths = buildSitemap(ORIGIN).map((entry) => entry.url.slice(ORIGIN.length));
    expect(paths).toEqual(["/", "/termos", "/privacidade"]);
    expect(paths.some(isBlocked)).toBe(false);
  });
});
