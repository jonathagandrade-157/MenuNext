import { beforeEach, describe, expect, it, vi } from "vitest";

// Verificação de FIAÇÃO com dependências simuladas (não é validação de produção): as ações do checkout público usam
// o caminho do servidor (callPublicRpc) depois dos limites, e a venda de balcão usa a sessão do membro.
const h = vi.hoisted(() => ({
  publicRpc: vi.fn(),
  sessionRpc: vi.fn(),
  ipLimit: vi.fn(),
  storeLimit: vi.fn(),
  revalidate: vi.fn(),
  human: vi.fn(),
  distance: vi.fn(),
  publicOrder: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: h.revalidate }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));
vi.mock("@/lib/publicRpc", () => ({ callPublicRpc: h.publicRpc, CHECKOUT_UNAVAILABLE: "checkout_unavailable" }));
vi.mock("@/lib/humanCheck", () => ({ humanTokenError: h.human }));
vi.mock("@/lib/rateLimit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rateLimit")>()),
  checkIpRateLimit: h.ipLimit,
  getClientIp: async () => "203.0.113.7",
  checkRateLimit: h.storeLimit,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
    rpc: h.sessionRpc,
  }),
}));
vi.mock("@/lib/tenant", () => ({ getMyRestaurant: async () => ({ id: "r1", slug: "loja-a" }), redirectIfBlocked: async () => {} }));
vi.mock("@/lib/cash", () => ({ getCurrentCashSession: async () => ({ id: "c1" }) }));
vi.mock("@/lib/actions/delivery-quote", () => ({ resolveDeliveryDistanceForOrder: h.distance }));
vi.mock("@/lib/store", () => ({ getPublicProductDetail: async () => null, getPublicOrder: h.publicOrder }));
vi.mock("@/lib/storage/assets", () => ({ getPublicAssetUrl: () => "" }));

import { advanceOrderStatusAction, submitOrderAction, type SubmitOrderInput } from "./orders";
import { STATUS_CONFLICT_MESSAGE } from "@/lib/orderErrors";
import { validateCouponAction } from "./couponValidate";
import { submitScheduledOrderAction, type SubmitScheduledOrderInput } from "./scheduleOrder";
import { submitTableOrderAction, type SubmitTableOrderInput } from "./tableOrder";
import { createCounterOrderAction, getCounterQuoteAction } from "./counterOrders";

const order: SubmitOrderInput = {
  slug: "loja-a",
  customerName: "Cliente Teste",
  customerPhone: "(11) 99999-0001",
  fulfillmentType: "pickup",
  delivery: null,
  paymentMethod: "pix",
  changeFor: null,
  observation: "",
  items: [{ product_id: "p1", quantity: 1, addon_ids: [], observation: "" }] as unknown as SubmitOrderInput["items"],
  idempotencyKey: "key-123",
  couponCode: null,
};

beforeEach(() => {
  h.publicRpc.mockReset();
  h.sessionRpc.mockReset();
  h.ipLimit.mockReset().mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
  h.storeLimit.mockReset().mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
  h.human.mockReset().mockResolvedValue(null);
  h.distance.mockReset().mockResolvedValue({ ok: true, distanceKm: null });
  h.publicOrder.mockReset().mockResolvedValue(null);
});

describe("submitOrderAction — desafio anti-robô (Turnstile)", () => {
  it("repassa o token e a ação 'pedido' à verificação; passando, cria o pedido normalmente", async () => {
    h.publicRpc.mockResolvedValue({ data: [{ public_id: "pub-1", order_number: 7 }], error: null });
    const result = await submitOrderAction({ ...order, captchaToken: "tok-123" });
    expect(result.status).toBe("success");
    expect(h.human).toHaveBeenCalledWith("tok-123", "pedido", { requiredWhereMandatory: true });
  });
  it("verificação negada: o pedido NÃO é criado, os limites de loja/telefone NÃO são gastos e o banco não é tocado", async () => {
    h.human.mockResolvedValue("Confirme que você não é um robô e tente novamente.");
    const result = await submitOrderAction({ ...order, captchaToken: "ruim" });
    expect(result).toEqual({ status: "error", message: "Confirme que você não é um robô e tente novamente." });
    expect(h.storeLimit).not.toHaveBeenCalled();
    expect(h.publicRpc).not.toHaveBeenCalled();
  });
  it("token ausente chega à verificação como ausente (quem decide é o servidor, nunca o cliente)", async () => {
    h.human.mockResolvedValue("Confirme que você não é um robô e tente novamente.");
    const result = await submitOrderAction(order);
    expect(h.human).toHaveBeenCalledWith(undefined, "pedido", { requiredWhereMandatory: true });
    expect(result.status).toBe("error");
    expect(h.publicRpc).not.toHaveBeenCalled();
  });
  it("ordem: o limite por IP vem ANTES do desafio (robô insistente é freado sem gastar chamadas à Cloudflare)", async () => {
    h.ipLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 60 });
    const result = await submitOrderAction({ ...order, captchaToken: "tok" });
    expect(result.status).toBe("error");
    expect(h.human).not.toHaveBeenCalled();
  });
  it("corpo forjado com captchaToken de tipo errado ou gigante é recusado antes de qualquer limite, desafio ou banco", async () => {
    for (const captchaToken of [123, {}, "x".repeat(2049)]) {
      const result = await submitOrderAction({ ...order, captchaToken } as unknown as SubmitOrderInput);
      expect(result.status, String(captchaToken).slice(0, 8)).toBe("error");
    }
    expect(h.ipLimit).not.toHaveBeenCalled();
    expect(h.human).not.toHaveBeenCalled();
    expect(h.publicRpc).not.toHaveBeenCalled();
  });
});

describe("submitOrderAction (checkout público)", () => {
  it("cria o pedido pelo caminho do servidor, repassando a chave de idempotência, e nunca pela sessão", async () => {
    h.publicRpc.mockResolvedValue({ data: [{ public_id: "pub-1", order_number: 7 }], error: null });
    const result = await submitOrderAction(order);
    expect(result).toEqual({ status: "success", publicId: "pub-1", orderNumber: 7 });
    expect(h.publicRpc).toHaveBeenCalledTimes(1);
    const [fn, args] = h.publicRpc.mock.calls[0];
    expect(fn).toBe("create_order");
    expect(args).toMatchObject({ p_slug: "loja-a", p_idempotency_key: "key-123", p_fulfillment_type: "pickup" });
    expect(h.sessionRpc).not.toHaveBeenCalled();
  });

  it("recusa tipo de entrega forjado (ex.: balcão) antes de qualquer limite ou chamada ao banco", async () => {
    const forged = { ...order, fulfillmentType: "counter" } as unknown as SubmitOrderInput;
    const result = await submitOrderAction(forged);
    expect(result.status).toBe("error");
    expect(h.ipLimit).not.toHaveBeenCalled();
    expect(h.publicRpc).not.toHaveBeenCalled();
  });

  it("limite por IP estourado: nada chega ao banco", async () => {
    h.ipLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 120 });
    const result = await submitOrderAction(order);
    expect(result.status).toBe("error");
    expect(h.publicRpc).not.toHaveBeenCalled();
  });

  it("limite por loja/telefone estourado: nada chega ao banco e a mensagem pede espera", async () => {
    h.storeLimit.mockImplementation(async (scope: string) =>
      scope === "pedido:fone" ? { allowed: false, retryAfterSeconds: 200 } : { allowed: true, retryAfterSeconds: 0 }
    );
    const result = await submitOrderAction(order);
    expect(result.status).toBe("error");
    if (result.status === "error") expect(result.message).toMatch(/minutos?/);
    expect(h.publicRpc).not.toHaveBeenCalled();
  });

  it("slug inventado não cria baldes e o pedido segue para a validação do banco", async () => {
    h.publicRpc.mockResolvedValue({ data: null, error: { message: "restaurant_not_found" } });
    const result = await submitOrderAction({ ...order, slug: "../../x" });
    expect(result.status).toBe("error");
    expect(h.storeLimit).not.toHaveBeenCalled();
  });

  it("erro de retaguarda do banco vira mensagem amigável (sem texto cru)", async () => {
    h.publicRpc.mockResolvedValue({ data: null, error: { message: "order_rate_limited" } });
    const result = await submitOrderAction(order);
    expect(result).toEqual({ status: "error", message: expect.stringMatching(/muitos pedidos/i) });
  });

  it("servidor sem a chave administrativa: falha fechada com aviso claro", async () => {
    h.publicRpc.mockResolvedValue({ data: null, error: { message: "checkout_unavailable" } });
    const result = await submitOrderAction(order);
    expect(result).toEqual({ status: "error", message: expect.stringMatching(/indisponível/i) });
  });
});

describe("corpo forjado ou gigante (Server Action é chamável por qualquer um)", () => {
  it("recusa 101 linhas de item, endereço gigante e chave de idempotência enorme sem gastar limite nem banco", async () => {
    const many = Array.from({ length: 101 }, () => order.items[0]);
    const big = "x".repeat(201);
    for (const bad of [
      { items: many },
      { fulfillmentType: "delivery", delivery: { zip: "", street: big, number: "1", complement: "", neighborhood: "b", city: "c", state: "SP", reference: "" } },
      { idempotencyKey: "k".repeat(101) },
      { items: [{ product_id: "p1", quantity: 100, addon_ids: [] }] },
      { items: [{ product_id: "p1", quantity: 1, addon_ids: Array.from({ length: 51 }, () => "a") }] },
      { couponCode: "c".repeat(65) },
    ]) {
      const result = await submitOrderAction({ ...order, ...bad } as unknown as SubmitOrderInput);
      expect(result.status).toBe("error");
    }
    expect(h.ipLimit).not.toHaveBeenCalled();
    expect(h.publicRpc).not.toHaveBeenCalled();
  });

  it("cupom com código gigante é recusado antes dos limites", async () => {
    const result = await validateCouponAction("loja-a", "c".repeat(65), 10);
    expect(result.status).toBe("error");
    expect(h.publicRpc).not.toHaveBeenCalled();
  });
});

describe("validateCouponAction", () => {
  it("valida pelo servidor depois dos limites", async () => {
    h.publicRpc.mockResolvedValue({
      data: [{ code: "PROMO10", discount_type: "percent", discount_value: "10", discount_amount: "5.00" }],
      error: null,
    });
    const result = await validateCouponAction("loja-a", "promo10", 50);
    expect(result).toMatchObject({ status: "success", code: "PROMO10", discountAmount: 5 });
    expect(h.publicRpc.mock.calls[0][0]).toBe("validate_coupon");
  });

  it("limite por loja estourado: o banco nem é consultado (adivinhar códigos não passa)", async () => {
    h.storeLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 30 });
    const result = await validateCouponAction("loja-a", "x", 50);
    expect(result.status).toBe("error");
    expect(h.publicRpc).not.toHaveBeenCalled();
  });
});

describe("createCounterOrderAction (PDV, membro logado)", () => {
  it("usa a sessão do membro e create_counter_order, nunca o caminho do servidor", async () => {
    h.sessionRpc.mockResolvedValue({ data: [{ public_id: "pub-9", order_number: 3 }], error: null });
    const result = await createCounterOrderAction({
      customerName: "",
      customerPhone: "",
      paymentMethod: "cash",
      changeFor: null,
      observation: "",
      items: [{ product_id: "p1", quantity: 1, addon_ids: [], observation: "" }] as never,
      idempotencyKey: "k-counter",
      couponCode: null,
    });
    expect(result).toEqual({ status: "success", publicId: "pub-9", orderNumber: 3 });
    expect(h.sessionRpc.mock.calls[0][0]).toBe("create_counter_order");
    expect(h.sessionRpc.mock.calls[0][1]).toMatchObject({ p_slug: "loja-a", p_idempotency_key: "k-counter" });
    expect(h.publicRpc).not.toHaveBeenCalled();
  });
});

describe("F05: contador de limite fora do ar NÃO libera pedido nem cupom (falha fechado)", () => {
  const down = { allowed: false, retryAfterSeconds: 0, unavailable: true };

  it("pedido: as duas camadas pedem falha fechada ao contador", async () => {
    h.publicRpc.mockResolvedValue({ data: [{ public_id: "pub-1", order_number: 7 }], error: null });
    await submitOrderAction(order);
    expect(h.ipLimit.mock.calls[0][2]).toEqual({ failClosed: true });
    for (const call of h.storeLimit.mock.calls) expect(call[3]).toEqual({ failClosed: true });
  });

  it("pedido: contador por IP fora do ar -> recusado, sem desafio e sem banco", async () => {
    h.ipLimit.mockResolvedValue(down);
    const result = await submitOrderAction({ ...order, captchaToken: "tok" });
    expect(result).toEqual({ status: "error", message: expect.stringContaining("Nada foi registrado") });
    expect(h.human).not.toHaveBeenCalled();
    expect(h.publicRpc).not.toHaveBeenCalled();
  });

  it("pedido: contador por loja/telefone fora do ar -> recusado, banco não é tocado", async () => {
    h.storeLimit.mockResolvedValue(down);
    const result = await submitOrderAction(order);
    expect(result.status).toBe("error");
    expect(result).toMatchObject({ message: expect.stringContaining("Nada foi registrado") });
    expect(h.publicRpc).not.toHaveBeenCalled();
  });

  it("cupom: contador fora do ar -> recusado sem chamar validate_coupon", async () => {
    h.ipLimit.mockResolvedValue(down);
    const result = await validateCouponAction("loja-a", "PROMO10", 50);
    expect(result).toMatchObject({ status: "error", message: expect.stringContaining("Nada foi registrado") });
    expect(h.publicRpc).not.toHaveBeenCalled();
    expect(h.ipLimit.mock.calls[0][2]).toEqual({ failClosed: true });
  });

  it("cupom: limite por loja fora do ar -> recusado", async () => {
    h.storeLimit.mockResolvedValue(down);
    const result = await validateCouponAction("loja-a", "PROMO10", 50);
    expect(result.status).toBe("error");
    expect(h.publicRpc).not.toHaveBeenCalled();
  });
});

describe("F05: frete por km usa só a distância calculada no servidor", () => {
  const delivery = {
    zip: "01001000", street: "Rua Teste", number: "10", complement: "", neighborhood: "Centro",
    city: "São Paulo", state: "SP", reference: "",
  };

  it("distância forjada no corpo é ignorada; create_order recebe a distância do servidor", async () => {
    h.distance.mockResolvedValue({ ok: true, distanceKm: 7.5 });
    h.publicRpc.mockResolvedValue({ data: [{ public_id: "pub-2", order_number: 8 }], error: null });
    const forged = {
      ...order,
      fulfillmentType: "delivery",
      delivery: { ...delivery, distanceKm: 0.1 },
      deliveryDistanceKm: 0.1,
      p_delivery_distance_km: 0.1,
    } as unknown as SubmitOrderInput;
    const result = await submitOrderAction(forged);
    expect(result.status).toBe("success");
    expect(h.distance).toHaveBeenCalledWith("loja-a", expect.objectContaining({ zip: "01001000" }));
    expect(h.publicRpc.mock.calls[0][1].p_delivery_distance_km).toBe(7.5);
  });

  it("servidor não conseguiu calcular a distância: pedido recusado, banco não é tocado", async () => {
    h.distance.mockResolvedValue({ ok: false, message: "Não conseguimos localizar o endereço." });
    const result = await submitOrderAction({ ...order, fulfillmentType: "delivery", delivery } as SubmitOrderInput);
    expect(result).toEqual({ status: "error", message: "Não conseguimos localizar o endereço." });
    expect(h.publicRpc).not.toHaveBeenCalled();
  });

  it("retirada nunca consulta distância e manda null ao banco", async () => {
    h.publicRpc.mockResolvedValue({ data: [{ public_id: "pub-3", order_number: 9 }], error: null });
    await submitOrderAction(order);
    expect(h.distance).not.toHaveBeenCalled();
    expect(h.publicRpc.mock.calls[0][1].p_delivery_distance_km).toBeNull();
  });
});

describe("F06: PDV recebe a recusa do banco quando o caixa fecha no meio da venda", () => {
  it("cash_not_open vira mensagem para reabrir o caixa", async () => {
    h.sessionRpc.mockResolvedValue({ data: null, error: { message: "cash_not_open" } });
    const result = await createCounterOrderAction({
      customerName: "", customerPhone: "", paymentMethod: "cash", changeFor: null, observation: "",
      items: [{ product_id: "p1", quantity: 1, addon_ids: [], observation: "" }] as never,
      idempotencyKey: "k-fechado", couponCode: null,
    });
    expect(result).toEqual({ status: "error", message: expect.stringMatching(/caixa está fechado/i) });
  });
});

describe("F12: avanço de status manda o status que a tela mostrava", () => {
  it("repassa p_expected_status e devolve o pedido avançado", async () => {
    h.sessionRpc.mockResolvedValue({
      data: { id: "o1", status: "confirmed", subtotal: "10", delivery_fee: "0", total: "10", change_for: null },
      error: null,
    });
    const result = await advanceOrderStatusAction("o1", "received");
    expect(h.sessionRpc).toHaveBeenCalledWith("advance_order_status", { p_order_id: "o1", p_expected_status: "received" });
    expect(result).toMatchObject({ status: "success", order: { status: "confirmed", total: 10 } });
  });

  it("status_conflict vira 'conflict' com o status atual, para a tela recarregar", async () => {
    h.revalidate.mockClear();
    h.sessionRpc.mockResolvedValue({ data: null, error: { message: "status_conflict", details: "preparing", code: "PT409" } });
    const result = await advanceOrderStatusAction("o1", "received");
    expect(result).toEqual({ status: "conflict", message: STATUS_CONFLICT_MESSAGE, currentStatus: "preparing" });
    expect(h.revalidate).not.toHaveBeenCalled();
  });

  it("outros erros seguem como erro comum", async () => {
    h.sessionRpc.mockResolvedValue({ data: null, error: { message: "invalid_transition" } });
    expect(await advanceOrderStatusAction("o1", "picked_up")).toEqual({
      status: "error",
      message: "Este pedido já está numa etapa final e não pode avançar mais.",
    });
  });
});

describe("submitOrderAction — o total gravado é o total que o cliente viu", () => {
  const stored = { public_id: "pub-1", order_number: 7, fulfillment_type: "pickup", payment_method: "pix", total: 25, differs: false };
  const missing = { message: "Could not find the function public.create_checkout_order(p_expected_total) in the schema cache" };

  it("com o total da tela, grava pela função que confere o total", async () => {
    h.publicRpc.mockResolvedValue({ data: [stored], error: null });
    const result = await submitOrderAction({ ...order, expectedTotal: 25 });
    expect(result).toEqual({ status: "success", publicId: "pub-1", orderNumber: 7 });
    expect(h.publicRpc).toHaveBeenCalledWith(
      "create_checkout_order",
      expect.objectContaining({
        p_expected_total: 25,
        p_loyalty_token: null,
        p_order: expect.objectContaining({ p_slug: "loja-a", p_idempotency_key: "key-123", p_fulfillment_type: "pickup" }),
      }),
    );
  });

  it("total mudou: nada é criado e a tela é avisada para confirmar de novo", async () => {
    h.publicRpc.mockResolvedValue({ data: null, error: { message: "total_changed" } });
    expect(await submitOrderAction({ ...order, expectedTotal: 25 })).toEqual({ status: "total_changed" });
    expect(h.publicRpc).toHaveBeenCalledTimes(1);
  });

  it("a chave já tinha um pedido diferente (resposta perdida): não diz que deu certo, mostra o que ficou gravado", async () => {
    h.publicRpc.mockResolvedValue({ data: [{ ...stored, fulfillment_type: "delivery", total: "30.00", differs: true }], error: null });
    expect(await submitOrderAction({ ...order, expectedTotal: 25 })).toEqual({
      status: "already_placed", publicId: "pub-1", orderNumber: 7, fulfillmentType: "delivery", total: 30,
    });
  });

  it("banco sem a função nova: cria como antes e ainda confere a modalidade que ficou gravada", async () => {
    h.publicRpc.mockResolvedValueOnce({ data: null, error: missing }).mockResolvedValue({ data: [{ public_id: "pub-1", order_number: 7 }], error: null });
    h.publicOrder.mockResolvedValue({ fulfillment_type: "delivery", total: 30 });
    expect(await submitOrderAction({ ...order, expectedTotal: 25 })).toMatchObject({ status: "already_placed", fulfillmentType: "delivery", total: 30 });
    expect(h.publicRpc.mock.calls.map((c) => c[0])).toEqual(["create_checkout_order", "create_order"]);
  });

  const delivery = { zip: "01001000", street: "Rua A", number: "1", complement: "", neighborhood: "Bairro", city: "Cidade", state: "SP", reference: "" };

  it("sem distância, mas a tela já tinha total (taxa do bairro): o banco decide", async () => {
    h.distance.mockResolvedValue({ ok: false, message: "sem distância" });
    h.publicRpc.mockResolvedValue({ data: [{ ...stored, fulfillment_type: "delivery" }], error: null });
    const result = await submitOrderAction({ ...order, fulfillmentType: "delivery", delivery, expectedTotal: 37 } as SubmitOrderInput);
    expect(result.status).toBe("success");
  });

  it("sem distância e o banco precisa dela: devolve o motivo", async () => {
    h.distance.mockResolvedValue({ ok: false, message: "sem distância" });
    h.publicRpc.mockResolvedValue({ data: null, error: { message: "invalid_distance" } });
    const result = await submitOrderAction({ ...order, fulfillmentType: "delivery", delivery, expectedTotal: 37 } as SubmitOrderInput);
    expect(result).toEqual({ status: "error", message: "sem distância" });
  });
});

describe("mesa e retirada agendada: o total da tela é o gravado", () => {
  const items = order.items;
  const table: SubmitTableOrderInput = {
    slug: "loja-a", tableCode: "11111111-1111-4111-8111-111111111111", customerName: "", observation: "", items,
    idempotencyKey: "mesa-1", captchaToken: null, expectedTotal: 25,
  };
  const scheduled: SubmitScheduledOrderInput = {
    slug: "loja-a", scheduledFor: "2030-01-01T12:00:00.000Z", customerName: "Caio", customerPhone: "11999990001",
    paymentMethod: "card", observation: "", items, idempotencyKey: "ag-1", captchaToken: null, expectedTotal: 25,
  };
  const row = { public_id: "pub-1", order_number: 7, fulfillment_type: "dine_in", total: 25, differs: false };
  const missing = { message: "Could not find the function public.create_checkout_order" };
  const cases = [
    {
      name: "mesa",
      send: (expectedTotal: number | null) => submitTableOrderAction({ ...table, expectedTotal }),
      legacy: "create_table_order",
      sent: { p_table_code: table.tableCode, p_fulfillment_type: "dine_in", p_payment_method: "tab" },
    },
    {
      name: "agendado",
      send: (expectedTotal: number | null) => submitScheduledOrderAction({ ...scheduled, expectedTotal }),
      legacy: "create_scheduled_order",
      sent: { p_scheduled_for: scheduled.scheduledFor, p_fulfillment_type: "pickup", p_payment_method: "card" },
    },
  ];

  for (const c of cases) {
    it(`${c.name}: envia o total visto pela função que confere`, async () => {
      h.publicRpc.mockResolvedValue({ data: [row], error: null });
      expect(await c.send(25)).toEqual({ status: "success", publicId: "pub-1", orderNumber: 7 });
      expect(h.publicRpc).toHaveBeenCalledWith(
        "create_checkout_order",
        expect.objectContaining({ p_expected_total: 25, p_order: expect.objectContaining(c.sent) }),
      );
    });

    it(`${c.name}: total mudou ou pedido antigo diferente não vira sucesso`, async () => {
      h.publicRpc.mockResolvedValueOnce({ data: null, error: { message: "total_changed" } });
      expect(await c.send(25)).toEqual({ status: "total_changed" });
      h.publicRpc.mockResolvedValueOnce({ data: [{ ...row, total: "30.00", differs: true }], error: null });
      expect(await c.send(25)).toMatchObject({ status: "already_placed", publicId: "pub-1", total: 30 });
    });

    it(`${c.name}: banco sem a função nova continua criando como antes`, async () => {
      h.publicRpc.mockResolvedValueOnce({ data: null, error: missing }).mockResolvedValue({ data: [{ public_id: "pub-1", order_number: 7 }], error: null });
      expect(await c.send(25)).toEqual({ status: "success", publicId: "pub-1", orderNumber: 7 });
      expect(h.publicRpc.mock.calls.map((call) => call[0])).toEqual(["create_checkout_order", c.legacy]);
    });

    it(`${c.name}: desafio recusado ou serviço fora não cria pedido nem gasta o limite da loja`, async () => {
      for (const message of ["Confirme que você não é um robô e tente novamente.", "Não foi possível confirmar que você não é um robô agora."]) {
        h.human.mockResolvedValue(message);
        expect(await c.send(25)).toEqual({ status: "error", message });
      }
      expect(h.human).toHaveBeenCalledWith(null, "pedido", { requiredWhereMandatory: true });
      expect(h.publicRpc).not.toHaveBeenCalled();
      expect(h.storeLimit).not.toHaveBeenCalled();
    });
  }
});

describe("JON-28: o balcão grava só o total que a tela mostrou", () => {
  const sale = {
    customerName: "", customerPhone: "", paymentMethod: "cash" as const, changeFor: null, observation: "",
    items: [{ product_id: "p1", quantity: 1, addon_ids: [], observation: "" }] as never,
    idempotencyKey: "k-total", couponCode: "PROMO10", expectedTotal: 22.5,
  };
  const saved = { public_id: "pub-7", order_number: 4, total: "22.50", differs: false };

  it("manda o total visto junto do pedido", async () => {
    h.sessionRpc.mockResolvedValue({ data: [saved], error: null });
    expect(await createCounterOrderAction(sale)).toEqual({ status: "success", publicId: "pub-7", orderNumber: 4 });
    expect(h.sessionRpc.mock.calls[0]).toEqual([
      "create_counter_checkout_order",
      { p_expected_total: 22.5, p_order: expect.objectContaining({ p_slug: "loja-a", p_coupon_code: "PROMO10" }) },
    ]);
  });

  it("cotação sem função ou sem o caminho do servidor não trava o balcão; item esgotado trava", async () => {
    const sale = { items: [{ product_id: "p1", quantity: 1, addon_ids: [], observation: "" }] as never, couponCode: null };
    for (const message of ["checkout_unavailable", "Could not find the function public.quote_checkout"]) {
      h.publicRpc.mockResolvedValueOnce({ data: null, error: { message } });
      expect(await getCounterQuoteAction(sale)).toEqual({ status: "unavailable" });
    }
    h.publicRpc.mockResolvedValueOnce({ data: null, error: { message: "product_unavailable" } });
    expect((await getCounterQuoteAction(sale)).status).toBe("error");
  });

  it("banco sem a migration: vende como antes, por create_counter_order", async () => {
    h.sessionRpc
      .mockResolvedValueOnce({ data: null, error: { message: "Could not find the function public.create_counter_checkout_order" } })
      .mockResolvedValueOnce({ data: [{ public_id: "pub-8", order_number: 5 }], error: null });
    expect(await createCounterOrderAction(sale)).toEqual({ status: "success", publicId: "pub-8", orderNumber: 5 });
    expect(h.sessionRpc.mock.calls.map((call) => call[0])).toEqual(["create_counter_checkout_order", "create_counter_order"]);
  });

  it("total mudou: avisa a tela e não tenta o caminho antigo", async () => {
    h.sessionRpc.mockResolvedValue({ data: null, error: { message: "total_changed" } });
    expect(await createCounterOrderAction(sale)).toEqual({ status: "total_changed" });
    expect(h.sessionRpc).toHaveBeenCalledTimes(1);
  });

  it("a chave já tinha venda com outro total: diz qual, em vez de confirmar a de agora", async () => {
    h.sessionRpc.mockResolvedValue({ data: [{ ...saved, total: "30.00", differs: true }], error: null });
    expect(await createCounterOrderAction(sale)).toEqual({ status: "already_placed", orderNumber: 4, total: 30 });
  });
});
