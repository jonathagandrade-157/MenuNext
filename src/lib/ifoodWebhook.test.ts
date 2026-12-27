import { describe, expect, it, vi } from "vitest";
import { handleIfoodWebhook, mapIfoodOrder, signIfoodBody } from "./ifoodWebhook";

const order = {
  displayId: "4821",
  orderType: "DELIVERY",
  customer: { name: "Cliente Teste", phone: { number: "0800 000 0000", localizer: "123" } },
  delivery: { deliveryAddress: { streetName: "Rua Um", streetNumber: "10", neighborhood: "Centro", city: "São Paulo", state: "SP" } },
  items: [{ name: "X-Burger", quantity: 2, unitPrice: 20, totalPrice: 46, externalCode: "abc", options: [{ name: "Bacon", quantity: 2, unitPrice: 3, price: 6 }] }],
  total: { subTotal: 46, deliveryFee: 7, additionalFees: 0.99, benefits: 5, orderAmount: 48.99 },
  payments: { prepaid: 48.99, pending: 0 },
};

const SECRET = "segredo-de-teste";
const event = (extra: object = {}) => JSON.stringify({ id: "e1", code: "PLC", orderId: "p1", merchantId: "m-a", createdAt: "2026-12-23T12:00:00Z", order, ...extra });

function deps(result: string | null = "created") {
  const apply = vi.fn(async () => ({ data: result, error: null }));
  return { enabled: true, secret: SECRET, apply };
}

describe("mapIfoodOrder", () => {
  it("monta entrega paga no app", () => {
    expect(mapIfoodOrder(order)).toMatchObject({
      type: "delivery", paymentMethod: "ifood", total: 48.99, discount: 5, deliveryFee: 7,
      observation: "Localizador do telefone: 123.", items: [{ quantity: 2, total: 46, options: [{ name: "2x Bacon", total: 6 }] }],
    });
  });

  it("cobrança na entrega em dinheiro, com troco, e retirada sem endereço", () => {
    const mapped = mapIfoodOrder({
      ...order, orderType: "TAKEOUT", customer: { name: "B" },
      payments: { pending: 48.99, methods: [{ type: "OFFLINE", method: "CASH", cash: { changeFor: 100 } }] },
    });
    expect(mapped).toMatchObject({ type: "pickup", paymentMethod: "cash", changeFor: 100, deliveryFee: 0, address: {}, observation: null });
  });

  it("divide mais de 99 unidades sem perder valor e aceita item por peso", () => {
    const many = mapIfoodOrder({ ...order, items: [{ name: "Coxinha", quantity: 150, unitPrice: 1, totalPrice: 150 }] });
    expect(many?.items.map((i) => [i.quantity, i.total])).toEqual([[99, 99], [51, 51]]);
    const weighed = mapIfoodOrder({ ...order, items: [{ name: "Açaí", quantity: 0.5, unit: "KG", unitPrice: 40, totalPrice: 20 }] });
    expect(weighed?.items[0]).toMatchObject({ name: "Açaí (0,5 kg)", quantity: 1, total: 20 });
  });

  it("recusa pedido sem itens, sem total ou com quantidade inválida", () => {
    expect(mapIfoodOrder({ ...order, items: [] })).toBeNull();
    expect(mapIfoodOrder({ ...order, total: {} })).toBeNull();
    expect(mapIfoodOrder({ ...order, items: [{ name: "x", quantity: 0 }] })).toBeNull();
  });
});

describe("handleIfoodWebhook", () => {
  it("fica desligado sem o modo simulado ou sem segredo", async () => {
    const d = deps();
    expect((await handleIfoodWebhook(event(), "x", { ...d, enabled: false })).status).toBe(503);
    expect((await handleIfoodWebhook(event(), "x", { ...d, secret: null })).status).toBe(503);
    expect(d.apply).not.toHaveBeenCalled();
  });

  it("recusa assinatura errada, ausente ou de outro corpo sem tocar o banco", async () => {
    const d = deps();
    const good = signIfoodBody(event(), SECRET);
    expect((await handleIfoodWebhook(event(), null, d)).status).toBe(401);
    expect((await handleIfoodWebhook(event(), signIfoodBody(event(), "outro"), d)).status).toBe(401);
    expect((await handleIfoodWebhook(event({ merchantId: "m-b" }), good, d)).status).toBe(401);
    expect(d.apply).not.toHaveBeenCalled();
  });

  it("repassa o evento assinado e traduz os resultados", async () => {
    const body = event();
    const send = (result: string | null) => handleIfoodWebhook(body, signIfoodBody(body, SECRET), deps(result));
    const d = deps();
    await handleIfoodWebhook(body, signIfoodBody(body, SECRET), d);
    expect(d.apply).toHaveBeenCalledWith(expect.objectContaining({ p_event_id: "e1", p_merchant_id: "m-a", p_external_id: "p1", p_code: "PLC" }));
    expect(await send("created")).toEqual({ status: 202, body: { result: "created" } });
    // resposta 2xx: o provedor não reenvia o pedido que a loja sem acesso não pode receber
    expect(await send("store_blocked")).toEqual({ status: 202, body: { result: "store_blocked" } });
    expect((await send("duplicate")).status).toBe(202);
    expect((await send("unknown_merchant")).status).toBe(403);
    expect((await send("needs_order")).status).toBe(422);
    expect((await send(null)).status).toBe(500);
  });

  it("responde ao keepalive e recusa corpo inválido", async () => {
    const d = deps();
    const alive = JSON.stringify({ code: "KEEPALIVE" });
    expect((await handleIfoodWebhook(alive, signIfoodBody(alive, SECRET), d)).status).toBe(202);
    expect((await handleIfoodWebhook("{", signIfoodBody("{", SECRET), d)).status).toBe(400);
    expect(d.apply).not.toHaveBeenCalled();
  });
});
