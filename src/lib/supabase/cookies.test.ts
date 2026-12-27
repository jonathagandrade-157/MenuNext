import { afterEach, describe, expect, it, vi } from "vitest";

type Factory = (url: string, key: string, options?: { cookieOptions?: { secure?: boolean } }) => object;
const server = vi.fn<Factory>(() => ({ auth: { getUser: async () => ({ data: { user: null } }) } }));
const browser = vi.fn<Factory>(() => ({}));
vi.mock("@supabase/ssr", () => ({ createServerClient: server, createBrowserClient: browser }));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }));

/** Os cookies de sessão saem de três lugares; nenhum pode ficar para trás. */
async function secureFlags(nodeEnv: string) {
  vi.stubEnv("NODE_ENV", nodeEnv);
  vi.resetModules();
  server.mockClear();
  browser.mockClear();
  const { NextRequest } = await import("next/server");
  await (await import("./server")).createClient();
  (await import("./client")).createClient();
  await (await import("@/proxy")).proxy(new NextRequest("http://localhost/painel"));
  return [...server.mock.calls, ...browser.mock.calls].map((call) => call[2]?.cookieOptions?.secure);
}

describe("cookies de sessão", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("levam Secure em produção, no servidor, no proxy e no navegador", async () => {
    expect(await secureFlags("production")).toEqual([true, true, true]);
  });

  it("não levam Secure no desenvolvimento, que pode ser aberto por http na rede local", async () => {
    expect(await secureFlags("development")).toEqual([false, false, false]);
  });
});
