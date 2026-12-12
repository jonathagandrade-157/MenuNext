/**
 * Roteiro E2E LOCAL (Fase 5) com o CÓDIGO REAL das Server Actions, Auth real (GoTrue), PostgREST e Postgres locais.
 * Só roda via `node scripts/homologacao/local-supabase.mjs integration` (seed limpo antes e depois).
 *
 * Roteiro, em ordem (cada `it` depende do anterior):
 *   1. loja aberta às 12:30 e às 22:30 (BRT) — no banco e no app, com o horário real do seed (10:00–23:00);
 *   2. STAFF abre o caixa com R$ 100;
 *   3. pedido online de R$ 59 (pelo servidor) e idempotência;
 *   4. Kanban/KDS: o pedido aparece; esteira completa com status esperado; clique de tela velha recusado;
 *   5. venda de balcão em dinheiro de R$ 31; venda no cartão de R$ 25 cancelada antes do fechamento;
 *   6. STAFF não vê histórico nem cancelamentos;
 *   7. fechamento com R$ 131 (100 + 31): diferença zero;
 *   8. cancelamento DEPOIS do fechamento não muda o histórico e fica registrado;
 *   9. chamada anon direta às funções do checkout é recusada.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  RUN,
  USERS,
  adminClient,
  anonClient,
  assertLocalTarget,
  clientWithJwt,
  enabled,
  must,
  ok,
  phone,
  session,
  signIn,
  type AnyClient,
} from "./localHarness";

vi.mock("next/headers", async () => (await import("./localHarness")).headersModule());
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/navigation", async () => (await import("./localHarness")).navigationModule());
vi.mock("@/lib/supabase/server", async () => (await import("./localHarness")).serverClientModule());

const SLUG = "lanchonete-teste";

describe.skipIf(!enabled)("Roteiro E2E local (Lanchonete Teste)", () => {
  let admin: AnyClient;
  let lanche = "";
  let burger = "";
  let refri = "";
  let queijo = "";
  let ownerJwt = "";
  let staffJwt = "";
  let onlineOrderId = "";
  let cashSaleId = "";
  let cardSaleId = "";
  let sessionId = "";
  const key = (tag: string) => `e2e-${RUN}-${tag}`;
  const asStaff = () => (session.jwt = staffJwt);
  const asOwner = () => (session.jwt = ownerJwt);

  beforeAll(async () => {
    assertLocalTarget();
    admin = adminClient();
    lanche = (await must(admin.from("restaurants").select("id").eq("slug", SLUG).single(), "loja")).id;
    const products = await must(admin.from("products").select("id, name").eq("restaurant_id", lanche), "produtos");
    burger = products.find((p) => p.name === "X-Burger Teste")!.id;
    refri = products.find((p) => p.name === "Refrigerante Teste")!.id;
    queijo = (await must(admin.from("addons").select("id").eq("restaurant_id", lanche).eq("name", "Queijo extra").single(), "adicional")).id;
    ownerJwt = await signIn(USERS.ownerA);
    staffJwt = await signIn(USERS.staffB);
    session.ip = "198.51.100.77";
  }, 60_000);

  it("1. loja aberta às 12:30 e às 22:30 (BRT) com o horário real 10:00–23:00 — banco e app concordam", async () => {
    const { isWithinBusinessHours } = await import("@/lib/storeHours");
    const hours = await must(admin.from("business_hours").select("day_of_week, opens_at, closes_at").eq("restaurant_id", lanche), "horario");
    expect(hours.every((h) => h.opens_at.startsWith("10:00") && h.closes_at.startsWith("23:00"))).toBe(true);
    // segunda-feira 14/12/2026
    for (const [at, expected] of [
      ["2026-12-14T12:30:00-03:00", true],
      ["2026-12-14T22:30:00-03:00", true],
      ["2026-12-14T09:59:00-03:00", false],
      ["2026-12-14T23:00:00-03:00", false],
    ] as const) {
      const db = await admin.rpc("_restaurant_open_at", { p_restaurant_id: lanche, p_at: at });
      expect(db.error, at).toBeNull();
      expect(db.data, `banco ${at}`).toBe(expected);
      expect(isWithinBusinessHours(hours, new Date(at)), `app ${at}`).toBe(expected);
    }
    // O pedido abaixo é feito AGORA: se o relógio da máquina estiver fora de 10–23 BRT, a loja fica 24 h só para o
    // ensaio (registrado no relatório); dentro do horário, segue o horário real.
    const nowOpen = isWithinBusinessHours(hours, new Date());
    if (!nowOpen) {
      await ok(admin.from("business_hours").update({ opens_at: "00:00", closes_at: "00:00" }).eq("restaurant_id", lanche), "24h");
    }
    console.log(`[e2e] horário real usado no pedido: ${nowOpen ? "sim (dentro de 10–23 BRT)" : "não — loja em 24 h para o ensaio"}`);
  });

  it("2. STAFF abre o caixa com R$ 100", async () => {
    const { openCashAction } = await import("@/lib/actions/cashSession");
    const { getCurrentCashSession } = await import("@/lib/cash");
    asStaff();
    expect(await openCashAction(100)).toEqual({ status: "success" });
    const current = await getCurrentCashSession(clientWithJwt(staffJwt));
    expect(current).toMatchObject({ openingAmount: 100, expectedCash: 100 });
    sessionId = current?.id ?? "";
    expect(sessionId).not.toBe("");
    session.jwt = "";
  });

  it("3. pedido online de R$ 59 pelo servidor; repetir a chave não duplica", async () => {
    const { submitOrderAction } = await import("@/lib/actions/orders");
    const input = {
      slug: SLUG, customerName: "Cliente Sintético E2E", customerPhone: phone(5901), fulfillmentType: "pickup" as const,
      delivery: null, paymentMethod: "cash" as const, changeFor: null, observation: "",
      items: [
        { product_id: burger, quantity: 1, addon_ids: [queijo], observation: "" },
        { product_id: burger, quantity: 1, addon_ids: [], observation: "" },
        { product_id: refri, quantity: 1, addon_ids: [], observation: "" },
      ] as never,
      idempotencyKey: key("online"), couponCode: null,
    };
    const first = await submitOrderAction(input);
    const again = await submitOrderAction(input);
    expect(first.status, JSON.stringify(first)).toBe("success");
    expect(again).toEqual(first);
    const rows = await must(admin.from("orders").select("id, total, status, cash_session_id").eq("idempotency_key", key("online")), "pedido");
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].total)).toBe(59);
    expect(rows[0].cash_session_id).toBeNull(); // pedido online não entra no caixa
    onlineOrderId = rows[0].id;
  });

  it("4. Kanban/KDS mostram o pedido; esteira completa com status esperado; clique de tela velha recusado", async () => {
    const { getActiveOrdersForKanban, getKanbanColumnForStatus, KDS_COLUMN_IDS } = await import("@/lib/orders");
    const { advanceOrderStatusAction } = await import("@/lib/actions/orders");
    const staff = clientWithJwt(staffJwt);
    const board = await getActiveOrdersForKanban(staff, lanche);
    const card = board.find((o) => o.id === onlineOrderId);
    expect(card?.status).toBe("received");
    expect(KDS_COLUMN_IDS).toContain(getKanbanColumnForStatus("received"));

    asStaff();
    const flow = ["received", "confirmed", "preparing", "ready", "picked_up"] as const;
    const columns: (string | null)[] = [];
    for (let i = 0; i < flow.length - 1; i++) {
      const result = await advanceOrderStatusAction(onlineOrderId, flow[i]);
      expect(result.status, JSON.stringify(result)).toBe("success");
      if (result.status === "success") {
        expect(result.order.status).toBe(flow[i + 1]);
        columns.push(getKanbanColumnForStatus(result.order.status));
      }
      if (flow[i] === "confirmed") {
        // Tela desatualizada (outro operador/KDS ainda mostrando "received"): recusado, nada muda.
        const stale = await advanceOrderStatusAction(onlineOrderId, "received");
        expect(stale).toMatchObject({ status: "conflict", currentStatus: "preparing" });
      }
    }
    session.jwt = "";
    expect(columns.filter(Boolean).length).toBeGreaterThan(0);
    const history = await must(
      admin.from("order_status_history").select("from_status, to_status").eq("order_id", onlineOrderId),
      "historico",
    );
    expect(history.map((h) => `${h.from_status}>${h.to_status}`).sort()).toEqual(
      ["confirmed>preparing", "preparing>ready", "ready>picked_up", "received>confirmed"],
    );
    const after = await getActiveOrdersForKanban(staff, lanche);
    expect(after.find((o) => o.id === onlineOrderId)?.status ?? "fora do quadro").not.toBe("received");
  });

  it("5. venda de balcão em dinheiro R$ 31; venda no cartão R$ 25 cancelada antes do fechamento", async () => {
    const { createCounterOrderAction } = await import("@/lib/actions/counterOrders");
    const { cancelOrderAction } = await import("@/lib/actions/orders");
    const { getCurrentCashSession } = await import("@/lib/cash");
    asStaff();
    const sale = (paymentMethod: "cash" | "card", items: unknown[], tag: string) =>
      createCounterOrderAction({
        customerName: "", customerPhone: "", paymentMethod, changeFor: null, observation: "",
        items: items as never, idempotencyKey: key(tag), couponCode: null,
      });
    const cash = await sale("cash", [
      { product_id: burger, quantity: 1, addon_ids: [], observation: "" },
      { product_id: refri, quantity: 1, addon_ids: [], observation: "" },
    ], "dinheiro");
    const card = await sale("card", [{ product_id: burger, quantity: 1, addon_ids: [], observation: "" }], "cartao");
    expect(cash.status, JSON.stringify(cash)).toBe("success");
    expect(card.status, JSON.stringify(card)).toBe("success");
    cashSaleId = (await must(admin.from("orders").select("id").eq("idempotency_key", key("dinheiro")).single(), "venda")).id;
    cardSaleId = (await must(admin.from("orders").select("id").eq("idempotency_key", key("cartao")).single(), "venda")).id;

    expect(await cancelOrderAction(cardSaleId, "Cliente desistiu (ensaio)")).toMatchObject({ status: "success" });
    session.jwt = "";
    const current = await getCurrentCashSession(clientWithJwt(staffJwt));
    expect(current).toMatchObject({ ordersCount: 1, totalSales: 31, cashSales: 31, cardSales: 0, expectedCash: 131 });
    const cancel = await must(admin.from("cash_cancellations").select("after_close, reason, amount").eq("order_id", cardSaleId).single(), "registro");
    expect(cancel).toEqual({ after_close: false, reason: "Cliente desistiu (ensaio)", amount: 25 });
  });

  it("6. STAFF não vê o histórico do caixa nem os cancelamentos; OWNER vê", async () => {
    const { getCashHistory } = await import("@/lib/cash");
    expect(await getCashHistory(clientWithJwt(staffJwt))).toEqual([]);
    const staffList = await clientWithJwt(staffJwt).rpc("cash_cancellations_list", { p_session_id: sessionId });
    expect(staffList.data ?? []).toEqual([]);
    expect((await getCashHistory(clientWithJwt(ownerJwt))).length).toBeGreaterThan(0);
  });

  it("7. fechamento com R$ 131: esperado 131, diferença zero", async () => {
    const { closeCashAction } = await import("@/lib/actions/cashSession");
    asStaff();
    const result = await closeCashAction(131, "Fechamento do roteiro E2E");
    session.jwt = "";
    expect(result.status, JSON.stringify(result)).toBe("success");
    if (result.status === "success") {
      expect(result.closing).toMatchObject({ expectedCash: 131, countedCash: 131, difference: 0, ordersCount: 1, totalSales: 31 });
    }
  });

  it("8. cancelamento DEPOIS do fechamento não altera o histórico e fica registrado", async () => {
    const { cancelOrderAction } = await import("@/lib/actions/orders");
    const { getCashHistory } = await import("@/lib/cash");
    const before = (await getCashHistory(clientWithJwt(ownerJwt)))[0];
    asOwner();
    expect(await cancelOrderAction(cashSaleId, "Estorno após o fechamento (ensaio)")).toMatchObject({ status: "success" });
    session.jwt = "";
    const after = (await getCashHistory(clientWithJwt(ownerJwt)))[0];
    expect(after).toEqual(before);
    expect(after).toMatchObject({ ordersCount: 1, totalSales: 31, expectedCash: 131, countedCash: 131, difference: 0 });
    const list = await must(clientWithJwt(ownerJwt).rpc("cash_cancellations_list", { p_session_id: sessionId }), "lista");
    expect((list as { after_close: boolean; reason: string }[]).map((c) => [c.after_close, c.reason])).toEqual([
      [false, "Cliente desistiu (ensaio)"],
      [true, "Estorno após o fechamento (ensaio)"],
    ]);
    // e o banco não deixa reescrever a sessão fechada
    const tamper = await admin.from("cash_sessions").update({ counted_cash: 1 }).eq("id", sessionId);
    expect(tamper.error?.message ?? "").toMatch(/cash_session_closed/);
  });

  it("9. chamada anon direta às funções do checkout é recusada", async () => {
    const anon = anonClient();
    const r = await anon.rpc("create_order", {
      p_slug: SLUG, p_customer_name: "x", p_customer_phone: phone(5999), p_fulfillment_type: "pickup", p_payment_method: "cash",
      p_items: [{ product_id: burger, quantity: 1, addon_ids: [], observation: "" }], p_idempotency_key: key("anon"),
    });
    expect(r.error?.message ?? "").toMatch(/permission denied/i);
    const v = await anon.rpc("validate_coupon", { p_slug: SLUG, p_code: "TESTE10", p_subtotal: 50 });
    expect(v.error?.message ?? "").toMatch(/permission denied/i);
    const rows = await must(admin.from("orders").select("id").eq("idempotency_key", key("anon")), "anon");
    expect(rows).toHaveLength(0);
  });
});
