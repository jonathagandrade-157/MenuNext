import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ rpc: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/tenant", () => ({ requireMasterPage: async () => ({ supabase: { rpc: h.rpc } }) }));
vi.mock("next/cache", () => ({ revalidatePath: h.revalidate }));

import { setRestaurantFeatureAction } from "@/lib/actions/master";
import { getMasterRestaurantFeatures } from "./restaurantFeatures";

const ID = "11111111-1111-4111-8111-111111111111";
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
const send = (values: Record<string, string>) => setRestaurantFeatureAction({ status: "idle" }, form(values));

beforeEach(() => {
  vi.unstubAllEnvs();
  h.rpc.mockReset().mockResolvedValue({ data: null, error: null });
  h.revalidate.mockReset();
});

describe("recursos por restaurante no Master", () => {
  it("sem linha = desligado; mostra a variável geral; erro na leitura esconde o cartão", async () => {
    vi.stubEnv("CART_REMINDERS", "simulado");
    vi.stubEnv("WHATSAPP_NOTICES", "");
    h.rpc.mockResolvedValue({ data: [{ feature: "cart_reminders", enabled: true, updated_at: "2026-12-25T10:00:00Z", updated_by_name: "Ana" }], error: null });
    const list = await getMasterRestaurantFeatures({ rpc: h.rpc } as never, ID);
    expect(list?.map((f) => [f.feature, f.enabled, f.generalOn, f.updatedByName])).toEqual([
      ["whatsapp_notices", false, false, null],
      ["cart_reminders", true, true, "Ana"],
    ]);
    h.rpc.mockResolvedValue({ data: null, error: { message: "Could not find the function" } });
    expect(await getMasterRestaurantFeatures({ rpc: h.rpc } as never, ID)).toBeNull();
  });

  it("liga e desliga pela função do banco e atualiza a página", async () => {
    expect(await send({ restaurantId: ID, feature: "cart_reminders", enabled: "1" })).toEqual({ status: "success" });
    expect(h.rpc).toHaveBeenCalledWith("master_set_restaurant_feature", { p_restaurant_id: ID, p_feature: "cart_reminders", p_enabled: true });
    expect(h.revalidate).toHaveBeenCalledWith(`/master/restaurantes/${ID}`);
    await send({ restaurantId: ID, feature: "whatsapp_notices", enabled: "0" });
    expect(h.rpc).toHaveBeenLastCalledWith("master_set_restaurant_feature", { p_restaurant_id: ID, p_feature: "whatsapp_notices", p_enabled: false });
  });

  it("dados inválidos não chegam ao banco; recusa do banco vira mensagem", async () => {
    for (const values of [
      { restaurantId: "x", feature: "cart_reminders", enabled: "1" },
      { restaurantId: ID, feature: "outro", enabled: "1" },
      { restaurantId: ID, feature: "cart_reminders", enabled: "sim" },
    ]) {
      expect((await send(values)).status).toBe("error");
    }
    expect(h.rpc).not.toHaveBeenCalled();
    h.rpc.mockResolvedValue({ data: null, error: { message: "not_authorized" } });
    expect(await send({ restaurantId: ID, feature: "cart_reminders", enabled: "1" })).toEqual({
      status: "error",
      message: "Você não tem permissão para alterar os recursos.",
    });
  });
});
