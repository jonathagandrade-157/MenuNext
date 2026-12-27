import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER } from "next/constants";
import { afterEach, describe, expect, it, vi } from "vitest";
import nextConfig from "../../next.config";

// O pedido do cliente exige o anti-robô em produção (turnstileRequired): publicar sem as chaves recusaria todo pedido.
const both = { NEXT_PUBLIC_TURNSTILE_SITE_KEY: "1x00000000000000000000AA", TURNSTILE_SECRET_KEY: "segredo-de-teste" };
const stub = (env: Record<string, string>) => {
  for (const [name, value] of Object.entries({ VERCEL_ENV: "", NEXT_PUBLIC_TURNSTILE_SITE_KEY: "", TURNSTILE_SECRET_KEY: "", ...env })) {
    vi.stubEnv(name, value);
  }
};

describe("build de produção sem as chaves do anti-robô", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("para, dizendo qual chave falta e sem mostrar valor", () => {
    for (const missing of Object.keys(both)) {
      stub({ VERCEL_ENV: "production", ...both, [missing]: "  " });
      expect(() => nextConfig(PHASE_PRODUCTION_BUILD), missing).toThrow(missing);
    }
    stub({ VERCEL_ENV: "production", TURNSTILE_SECRET_KEY: "segredo-de-teste" });
    expect(() => nextConfig(PHASE_PRODUCTION_BUILD)).not.toThrow(/segredo-de-teste/);
    stub({ VERCEL_ENV: "production" });
    expect(() => nextConfig(PHASE_PRODUCTION_BUILD)).toThrow(/NEXT_PUBLIC_TURNSTILE_SITE_KEY e TURNSTILE_SECRET_KEY/);
  });

  it("passa em produção com as duas", () => {
    stub({ VERCEL_ENV: "production", ...both });
    expect(nextConfig(PHASE_PRODUCTION_BUILD)).toHaveProperty("headers");
  });

  it("não interfere em preview, CI, build local nem desenvolvimento", () => {
    for (const VERCEL_ENV of ["preview", "development", ""]) {
      stub({ VERCEL_ENV });
      expect(() => nextConfig(PHASE_PRODUCTION_BUILD)).not.toThrow();
    }
    stub({ VERCEL_ENV: "production" });
    expect(() => nextConfig(PHASE_DEVELOPMENT_SERVER)).not.toThrow();
    expect(() => nextConfig(PHASE_PRODUCTION_SERVER)).not.toThrow();
  });
});
