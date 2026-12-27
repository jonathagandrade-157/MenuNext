import { describe, expect, it } from "vitest";
import { scrubBreadcrumb, scrubSensitiveRequestData } from "./sentryScrub";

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

describe("chamada ao mapa: o endereço do cliente vai na URL", () => {
  const query = "address=Rua+Um%2C+10&region=br&key=chave-do-mapa";
  const url = `https://maps.googleapis.com/maps/api/geocode/json?${query}`;

  it("não sai em span, atributo, migalha nem nome, com ou sem o resto da URL", () => {
    const event = scrubSensitiveRequestData({
      transaction: `GET ${url}`,
      contexts: { trace: { data: { "url.full": url } } },
      spans: [{ description: `fetch GET ${url}`, data: { "http.url": url, "http.query": `?${query}`, "url.query": query } }],
      breadcrumbs: [{ category: "http", data: { url, "http.query": `?${query}` } }],
      extra: { urls: [url] },
    } as never);
    const text = JSON.stringify(event);
    expect(text).not.toMatch(/Rua\+Um|chave-do-mapa/);
    // o resto continua servindo para diagnóstico
    expect(text).toContain("https://maps.googleapis.com/maps/api/geocode/json?[removido]");
  });

  it("não quebra com propriedade somente de leitura (se o filtro lança, o evento se perde)", () => {
    const readOnly = Object.defineProperties({}, {
      $: { enumerable: true, get: () => ({ url }) },
      texto: { enumerable: true, get: () => url },
    });
    expect(() => scrubSensitiveRequestData({ extra: { readOnly } } as never)).not.toThrow();
  });

  it("limpa a migalha já na criação", () => {
    expect(JSON.stringify(scrubBreadcrumb({ category: "http", data: { "http.query": `?${query}` } }))).not.toMatch(/Rua\+Um|chave-do-mapa/);
  });

  it("não mexe em outras URLs", () => {
    const other = "https://exemplo.invalid/pedidos?pagina=2&ordem=data";
    expect(scrubSensitiveRequestData({ spans: [{ description: other, data: {} }] } as never)).toEqual({ spans: [{ description: other, data: {} }] });
  });
});

describe("códigos de acesso no endereço", () => {
  const SECRET = "3f2b9c1e-7a55-4d0b-9a2e-5c1d8f0a1b2c";
  const paths = [
    `/convite/${SECRET}`,
    `/entregas/${SECRET}`,
    `/loja/x/mesa/${SECRET}`,
    `/loja/x/totem/${SECRET}`,
    `/loja/x/lembrete/${SECRET}`,
    `/loja/x/pedido/${SECRET}/rastreamento`,
    `/cadastro?next=%2Fconvite%2F${SECRET}`,
    `/auth/confirmar?code=${SECRET}`,
  ];

  it.each(paths)("tira o código de %s do evento e das migalhas", (path) => {
    const url = `https://app.exemplo.com${path}`;
    const event = scrubSensitiveRequestData({ request: { url, headers: { Referer: url } }, spans: [{ data: { "url.full": url } }] });
    expect(JSON.stringify(event)).not.toContain(SECRET);
    expect(JSON.stringify(scrubBreadcrumb({ category: "navigation", data: { from: path, to: url } }))).not.toContain(SECRET);
  });

  it("mantém o nome da rota e os caminhos do painel", () => {
    const event = scrubSensitiveRequestData({ request: { url: "https://app.exemplo.com/painel/pedidos/historico" }, transaction: "/convite/[token]" });
    expect(event.request.url).toBe("https://app.exemplo.com/painel/pedidos/historico");
    expect(event.transaction).toBe("/convite/[token]");
  });
});
