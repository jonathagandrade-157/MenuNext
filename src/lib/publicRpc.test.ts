// JON-121: sem a chave de servidor o checkout não faz nada (e não cai para a chave pública).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { callPublicRpc, CHECKOUT_UNAVAILABLE } from "@/lib/publicRpc";

const h = vi.hoisted(() => ({ configured: false, created: 0, rpc: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({
  isAdminConfigured: () => h.configured,
  createAdminClient: () => ((h.created += 1), { rpc: h.rpc }),
}));

const unavailable = { data: null, error: { message: CHECKOUT_UNAVAILABLE } };

beforeEach(() => {
  h.configured = false;
  h.created = 0;
  h.rpc.mockReset().mockResolvedValue({ data: [{ ok: 1 }], error: null });
});

describe("callPublicRpc falha fechado", () => {
  it("sem a chave de servidor não cria cliente nem chama o banco", async () => {
    expect(await callPublicRpc("create_order", { p_slug: "loja" })).toEqual(unavailable);
    expect(h.created).toBe(0);
  });

  it("com a chave, chama pelo cliente de servidor", async () => {
    h.configured = true;
    expect(await callPublicRpc("validate_coupon", { p_code: "X" })).toEqual({ data: [{ ok: 1 }], error: null });
    expect(h.rpc).toHaveBeenCalledWith("validate_coupon", { p_code: "X" });
  });

  it("falha de rede vira indisponível, sem lançar", async () => {
    h.configured = true;
    h.rpc.mockRejectedValue(new Error("rede"));
    expect(await callPublicRpc("preview_promotion", {})).toEqual(unavailable);
  });
});
