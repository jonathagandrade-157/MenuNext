import { beforeEach, describe, expect, it, vi } from "vitest";
import { ACTIONS } from "@/lib/actionInventory";

// JON-118, controle 6: loja com o acesso bloqueado (a tela mostra "O acesso ao painel está bloqueado") também não
// grava pela ação. Continuam valendo assinatura, leitura e o que conclui pedido em andamento.

const h = vi.hoisted(() => ({ state: null as string | null, writes: [] as string[] }));

const READ_RPC = new Set(["get_my_access_state", "is_platform_admin"]);
const WRITE_METHODS = new Set(["insert", "update", "upsert", "delete"]);
const restaurant = { id: "r1", slug: "loja-a", name: "Loja", onboarding_completed: true, onboarding_step: 7, logo_path: null, cover_path: null };

function query(table: string) {
  const row = table === "restaurants" ? restaurant : table === "restaurant_members" ? { role: "OWNER" } : { id: "x1" };
  const builder: object = new Proxy(
    {},
    {
      get(_target, key: string) {
        if (key === "then") return (resolve: (value: unknown) => unknown) => resolve({ data: [row], error: null, count: 0 });
        if (key === "maybeSingle" || key === "single") return async () => ({ data: row, error: null });
        if (WRITE_METHODS.has(key)) h.writes.push(`${key} ${table}`);
        return () => builder;
      },
    },
  );
  return builder;
}

function client() {
  return {
    auth: {
      getUser: async () => ({ data: { user: { id: "u1", email: "dono@homologacao.invalid", user_metadata: {} } }, error: null }),
      updateUser: async () => (h.writes.push("auth.updateUser"), { error: null }),
    },
    from: query,
    rpc: async (fn: string) => {
      if (!READ_RPC.has(fn)) h.writes.push(`rpc ${fn}`);
      return { data: fn === "get_my_access_state" ? h.state : [{}], error: null };
    },
    storage: {
      from: () => ({
        upload: async () => (h.writes.push("storage.upload"), { error: null }),
        remove: async () => (h.writes.push("storage.remove"), { error: null }),
        getPublicUrl: () => ({ data: { publicUrl: "" } }),
      }),
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => client(), isAdminConfigured: () => true }));
// aqui o que se confere é o acesso; o formato dos argumentos é o de inputLimits.test.ts
vi.mock("@/lib/actionInput", () => ({ requireInput: () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));

/** Não passam pelo bloqueio, cada uma com o motivo. Toda outra ação de dono, membro ou banco é bloqueada. */
const ALLOWED: Record<string, string> = {
  "cashSession:closeCashAction": "fecha o caixa do que já estava em andamento",
  "counterOrders:getCounterProductDetailAction": "leitura",
  "counterOrders:getCounterQuoteAction": "leitura",
  "counterOrders:previewCounterPromotionAction": "leitura",
  "counterOrders:validateCounterCouponAction": "leitura",
  "courier:assignCourierAction": "conclui pedido em andamento",
  "invites:acceptInviteAction": "quem aceita ainda não é da loja",
  "legalAcceptance:acceptTermsAction": "aceite da própria conta",
  "onboarding:checkSlugAvailability": "leitura",
  "orders:advanceOrderStatusAction": "conclui pedido em andamento",
  "orders:cancelOrderAction": "conclui pedido em andamento",
  "pendingPayment:getPendingPaymentLinkAction": "pagamento",
  "soldOut:listShiftItemsAction": "leitura",
  "stations:markStationReadyAction": "conclui pedido em andamento",
  "subscription:subscribeToPlanAction": "assinatura",
  "tables:closeTableBillAction": "conclui conta aberta",
};

const writes = Object.entries(ACTIONS).flatMap(([file, classes]) =>
  [...(classes.dono ?? []), ...(classes.membro ?? []), ...(classes.banco ?? [])].map((name) => `${file}:${name}`),
);
const blocked = writes.filter((id) => !(id in ALLOWED));

/** Argumentos para as ações que conferem o formato antes da sessão; as demais recebem um formulário vazio. */
const ARGS: Record<string, unknown[]> = {
  "cashSession:openCashAction": [10],
  "cashSession:recordCashMovementAction": ["supply", 10, "troco"],
  "counterOrders:createCounterOrderAction": [{ items: [{ product_id: "p1", quantity: 1, addon_ids: [], observation: "" }] }],
  "deliveryDelay:setShiftDelayAction": [0, 60],
};

async function call(id: string): Promise<string> {
  const [file, name] = id.split(":");
  const action = ((await import(`./${file}.ts`)) as Record<string, (...args: unknown[]) => unknown>)[name];
  try {
    await action(...(ARGS[id] ?? [{}, new FormData()]));
    return "respondeu";
  } catch (error) {
    return (error as Error).message;
  }
}

beforeEach(() => {
  h.writes.length = 0;
  h.state = null;
});

describe("loja bloqueada: escrita do painel", () => {
  it("a lista de exceções só cita ações que existem", () => {
    expect(Object.keys(ALLOWED).filter((id) => !writes.includes(id))).toEqual([]);
  });

  it.each(blocked)("%s: vai para o plano sem gravar nada", async (id) => {
    for (const state of ["trial_expired", "overdue", "cancelled", "blocked"]) {
      h.state = state;
      expect(await call(id), state).toBe("REDIRECT:/painel/plano");
      expect(h.writes, state).toEqual([]);
    }
  });

  it("concluir o que está em andamento continua: avançar, cancelar, fechar conta e caixa", async () => {
    h.state = "trial_expired";
    const orders = await import("./orders");
    await orders.advanceOrderStatusAction("o1", "preparing").catch(() => {});
    const { closeTableBillAction } = await import("./tables");
    await closeTableBillAction("b1", "pix").catch(() => {});
    const { closeCashAction } = await import("./cashSession");
    await closeCashAction(10, "").catch(() => {});
    expect(h.writes).toEqual(["rpc advance_order_status", "rpc table_bill_close", "rpc cash_close"]);
  });
});
