import { describe, expect, it } from "vitest";
import { scrubSensitiveRequestData } from "./sentryScrub";

describe("scrubSensitiveRequestData", () => {
  it("remove o token do webhook, Authorization, cookies e chaves de API, sem diferenciar maiúsculas", () => {
    const event = scrubSensitiveRequestData({
      request: {
        headers: {
          "asaas-access-token": "segredo-do-webhook",
          Authorization: "Bearer segredo-do-cron",
          Cookie: "sb=sessao",
          "X-Api-Key": "chave",
          access_token: "chave-asaas",
          "content-type": "application/json",
          "user-agent": "Asaas",
        },
        cookies: { sb: "sessao" },
      },
    });
    const headers = event.request.headers as Record<string, unknown>;
    for (const name of ["asaas-access-token", "Authorization", "Cookie", "X-Api-Key", "access_token"]) {
      expect(headers[name]).toBe("[removido]");
    }
    expect(headers["content-type"]).toBe("application/json");
    expect(headers["user-agent"]).toBe("Asaas");
    expect(event.request.cookies).toBe("[removido]");
    expect(JSON.stringify(event)).not.toMatch(/segredo|sessao|chave/);
  });

  it("evento sem requisição ou sem cabeçalhos passa sem erro", () => {
    expect(scrubSensitiveRequestData({})).toEqual({});
    expect(scrubSensitiveRequestData({ request: {} })).toEqual({ request: {} });
  });

  it("remove o corpo da requisição (senha, telefone, endereço), em texto ou objeto", () => {
    for (const data of ['{"password":"segredo"}', { password: "segredo" }, ""]) {
      const event = scrubSensitiveRequestData({ request: { data, url: "https://menunext.test/cadastro" } });
      expect(event.request.data).toBe("[removido]");
      expect(event.request.url).toBe("https://menunext.test/cadastro");
    }
  });

  it("transação: limpa também os atributos de spans que repetem cookie, credencial ou corpo", () => {
    const attributes = () => ({
      "http.request.header.cookie": "sb=sessao",
      "http.request.header.cookie.sb": "sessao",
      "http.request.header.asaas_access_token": "segredo",
      "http.request.body.data": "senha=segredo",
      "http.request.header.user_agent": "Navegador",
      "http.response.status_code": 200,
    });
    const event = scrubSensitiveRequestData({ contexts: { trace: { data: attributes() } }, spans: [{ data: attributes() }, {}] });
    expect(JSON.stringify(event)).not.toMatch(/segredo|sessao/);
    expect(event.contexts.trace.data["http.request.header.user_agent"]).toBe("Navegador");
    expect(event.contexts.trace.data["http.response.status_code"]).toBe(200);
  });
});
