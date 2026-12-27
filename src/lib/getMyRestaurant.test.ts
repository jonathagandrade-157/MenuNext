import { describe, expect, it, vi } from "vitest";
import { getMyRestaurant } from "./tenant";

vi.mock("next/navigation", () => ({ redirect: () => {} }));

// JON-118: a equipe não lê a tabela da loja; recebe as colunas de get_my_staff_restaurant.

type Reply = { data: unknown; error: null | { code?: string; message: string } };

function client(table: Reply, staff: Reply) {
  const calls: string[] = [];
  const supabase = {
    from: () => ({ select: () => ({ maybeSingle: async () => table }) }),
    rpc: async (name: string) => (calls.push(name), staff),
  } as unknown as Parameters<typeof getMyRestaurant>[0];
  return { supabase, calls };
}

const none: Reply = { data: null, error: null };

describe("loja de quem está logado", () => {
  it("o OWNER recebe a linha e não chama a função da equipe", async () => {
    const { supabase, calls } = client({ data: { id: "r1", payment_pix_key: "k" }, error: null }, none);
    expect(await getMyRestaurant(supabase)).toEqual({ id: "r1", payment_pix_key: "k" });
    expect(calls).toEqual([]);
  });

  it("a equipe recebe a loja pela função, sem chave Pix, plano nem assinatura", async () => {
    const { supabase, calls } = client(none, { data: [{ id: "r1", name: "Loja" }], error: null });
    const restaurant = await getMyRestaurant(supabase);
    expect(calls).toEqual(["get_my_staff_restaurant"]);
    expect(restaurant).toMatchObject({ id: "r1", name: "Loja", payment_pix_key: null, plan_id: null, subscription_current_period_end: null });
  });

  it("sem vínculo com loja continua null, também em banco sem a função", async () => {
    expect(await getMyRestaurant(client(none, { data: [], error: null }).supabase)).toBeNull();
    const missing = { data: null, error: { code: "PGRST202", message: "Could not find the function" } };
    expect(await getMyRestaurant(client(none, missing).supabase)).toBeNull();
  });

  it("falha na consulta não vira loja inexistente", async () => {
    await expect(getMyRestaurant(client(none, { data: null, error: { message: "timeout" } }).supabase)).rejects.toMatchObject({ message: "timeout" });
  });
});
