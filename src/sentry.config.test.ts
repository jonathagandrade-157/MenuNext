import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ init: vi.fn(), httpIntegration: vi.fn((options: unknown) => ({ name: "Http", options })) }));
vi.mock("@sentry/nextjs", () => ({ init: h.init, httpIntegration: h.httpIntegration }));

const sensitive = () => ({ request: { data: "senha=segredo", cookies: { sb: "sessao" } } });

describe("configuração do Sentry", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("servidor: não captura o corpo das requisições recebidas", async () => {
    await import("./sentry.server.config");
    expect(h.httpIntegration).toHaveBeenCalledWith({ maxIncomingRequestBodySize: "none", disableIncomingRequestSpans: true });
    expect(h.init.mock.calls[0][0].integrations).toHaveLength(1);
  });

  it.each(["server", "edge"])("%s: erros e transações passam pelo filtro", async (runtime) => {
    await (runtime === "server" ? import("./sentry.server.config") : import("./sentry.edge.config"));
    const options = h.init.mock.calls[0][0];
    for (const hook of ["beforeSend", "beforeSendTransaction"]) {
      expect(JSON.stringify(options[hook](sensitive()))).not.toMatch(/segredo|sessao/);
    }
  });
});
