import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isAuthServiceDown, resetAuthHealthCache } from "./authHealth";

const fetchMock = vi.fn();

beforeEach(() => {
  resetAuthHealthCache();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("isAuthServiceDown", () => {
  it("serviço respondendo: no ar", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    expect(await isAuthServiceDown()).toBe(false);
  });

  it("projeto pausado (5xx) ou endereço inacessível: fora do ar", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 540 }));
    expect(await isAuthServiceDown()).toBe(true);
    resetAuthHealthCache();
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    expect(await isAuthServiceDown()).toBe(true);
  });

  it("lentidão ou recusa da chave não escondem o formulário", async () => {
    fetchMock.mockRejectedValue(new DOMException("tempo esgotado", "TimeoutError"));
    expect(await isAuthServiceDown()).toBe(false);
    resetAuthHealthCache();
    fetchMock.mockResolvedValue(new Response("", { status: 401 }));
    expect(await isAuthServiceDown()).toBe(false);
  });

  it("consulta no máximo uma vez a cada 15 segundos e percebe quando o serviço volta", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed")).mockResolvedValue(new Response("{}", { status: 200 }));
    expect(await isAuthServiceDown(1_000)).toBe(true);
    expect(await isAuthServiceDown(10_000)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await isAuthServiceDown(17_000)).toBe(false);
  });
});
