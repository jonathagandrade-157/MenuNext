import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ publicRpc: vi.fn() }));
vi.mock("@/lib/publicRpc", () => ({ callPublicRpc: h.publicRpc }));

import { getStoreOffers } from "./storeFeatures";

const none = { whatsappNotices: false, cartReminders: false };
const general = (whatsapp: string, cart: string) => {
  vi.stubEnv("WHATSAPP_NOTICES", whatsapp);
  vi.stubEnv("CART_REMINDERS", cart);
};

beforeEach(() => {
  vi.unstubAllEnvs();
  h.publicRpc.mockReset().mockResolvedValue({ data: ["whatsapp_notices", "cart_reminders"], error: null });
});

describe("getStoreOffers", () => {
  it("variável geral desligada: nada é oferecido e o banco nem é consultado", async () => {
    general("", "");
    expect(await getStoreOffers("loja-a")).toEqual(none);
    expect(h.publicRpc).not.toHaveBeenCalled();
  });

  it("exige a variável geral E a loja", async () => {
    general("simulado", "simulado");
    expect(await getStoreOffers("loja-a")).toEqual({ whatsappNotices: true, cartReminders: true });
    expect(h.publicRpc).toHaveBeenCalledWith("get_store_features", { p_slug: "loja-a" });
    h.publicRpc.mockResolvedValue({ data: ["cart_reminders"], error: null });
    expect(await getStoreOffers("loja-a")).toEqual({ whatsappNotices: false, cartReminders: true });
    general("simulado", "");
    expect(await getStoreOffers("loja-a")).toEqual(none);
  });

  it("na dúvida, desligado: erro, função ausente ou resposta inesperada", async () => {
    general("simulado", "simulado");
    for (const response of [{ data: null, error: { message: "Could not find the function public.get_store_features" } }, { data: null, error: null }]) {
      h.publicRpc.mockResolvedValue(response);
      expect(await getStoreOffers("loja-a")).toEqual(none);
    }
  });
});
