/**
 * F05 — checkout público com o CÓDIGO REAL das Server Actions contra o Supabase LOCAL (Auth, PostgREST, Postgres).
 * Só roda via `node scripts/homologacao/local-supabase.mjs integration` (ver localHarness.ts). O comando refaz o seed
 * antes e depois e zera o contador de tentativas local: este arquivo muda horário/frete da Lanchonete Teste para o
 * ensaio e gasta limites reais.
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
  faults,
  must,
  ok,
  phone,
  session,
  signIn,
  type AnyClient,
} from "./localHarness";

const geo = vi.hoisted(() => ({ point: { lat: -23.55, lng: -46.633 } }));

vi.mock("next/headers", async () => (await import("./localHarness")).headersModule());
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/navigation", async () => (await import("./localHarness")).navigationModule());
vi.mock("@/lib/supabase/server", async () => (await import("./localHarness")).serverClientModule());
vi.mock("@/lib/supabase/admin", async (importOriginal) =>
  (await import("./localHarness")).adminModule(await importOriginal<typeof import("@/lib/supabase/admin")>()),
);
// Geocodificação é serviço externo (chave Google): aqui devolve um ponto fixo. A DISTÂNCIA continua calculada pelo
// servidor (haversine entre a loja e esse ponto); o teste prova que nada vindo do corpo do pedido entra no frete.
vi.mock("@/lib/geocoding", () => ({ geocodeAddress: async () => ({ ok: true, point: geo.point }) }));

const SLUG = "lanchonete-teste";
const STORE = { lat: -23.55, lng: -46.633 };

describe.skipIf(!enabled)("F05 — checkout público pelo servidor (Supabase local)", () => {
  let admin: AnyClient;
  let lanche = "";
  let lojaZ = "";
  let burger = "";
  let refri = "";
  let queijo = "";
  let ownerZJwt = "";
  let staffBJwt = "";
  let seq = 0;
  const key = (tag: string) => `f05-${RUN}-${tag}`;

  async function order(over: Record<string, unknown> = {}) {
    const { submitOrderAction } = await import("@/lib/actions/orders");
    seq += 1;
    return submitOrderAction({
      slug: SLUG,
      customerName: "Cliente Sintético",
      customerPhone: phone(seq),
      fulfillmentType: "pickup",
      delivery: null,
      paymentMethod: "cash",
      changeFor: null,
      observation: "",
      items: [{ product_id: burger, quantity: 1, addon_ids: [], observation: "" }] as never,
      idempotencyKey: key(`auto-${seq}`),
      couponCode: null,
      ...over,
    } as never);
  }

  async function countByKey(idempotencyKey: string) {
    const { count } = await admin.from("orders").select("id", { count: "exact", head: true }).eq("idempotency_key", idempotencyKey);
    return count ?? 0;
  }

  beforeAll(async () => {
    assertLocalTarget();
    admin = adminClient();
    const stores = await must(admin.from("restaurants").select("id, slug").in("slug", [SLUG, "loja-z"]), "lojas");
    lanche = stores.find((r) => r.slug === SLUG)!.id;
    lojaZ = stores.find((r) => r.slug === "loja-z")!.id;
    const products = await must(admin.from("products").select("id, name").eq("restaurant_id", lanche), "produtos");
    burger = products.find((p) => p.name === "X-Burger Teste")!.id;
    refri = products.find((p) => p.name === "Refrigerante Teste")!.id;
    queijo = (await must(admin.from("addons").select("id").eq("restaurant_id", lanche).eq("name", "Queijo extra").single(), "adicional")).id;
    // Ensaio fora do horário comercial também: loja aberta 24 h (abre = fecha) só durante este arquivo.
    await ok(admin.from("business_hours").update({ opens_at: "00:00", closes_at: "00:00" }).eq("restaurant_id", lanche), "horario");
    ownerZJwt = await signIn(USERS.ownerZ);
    staffBJwt = await signIn(USERS.staffB);
  }, 60_000);

  it("pedido online pelo servidor: aceito, total calculado no banco (2 X-Burger + queijo + refri = R$ 59)", async () => {
    session.ip = `198.18.${seq % 250}.1`;
    const result = await order({
      idempotencyKey: key("online-59"),
      items: [
        { product_id: burger, quantity: 1, addon_ids: [queijo], observation: "" },
        { product_id: burger, quantity: 1, addon_ids: [], observation: "" },
        { product_id: refri, quantity: 1, addon_ids: [], observation: "" },
      ],
    });
    expect(result.status, JSON.stringify(result)).toBe("success");
    const row = await must(admin.from("orders").select("total").eq("idempotency_key", key("online-59")).single(), "pedido");
    expect(Number(row.total)).toBe(59);
  });

  it("idempotência: repetir a mesma chave devolve o MESMO pedido e grava uma linha só", async () => {
    session.ip = "198.18.1.2";
    const first = await order({ idempotencyKey: key("idem"), customerPhone: phone(900) });
    const second = await order({ idempotencyKey: key("idem"), customerPhone: phone(900) });
    expect(first.status).toBe("success");
    expect(second).toEqual(first);
    expect(await countByKey(key("idem"))).toBe(1);
  });

  it("cupom: válido dá desconto; inexistente e abaixo do mínimo são recusados; validar não consome", async () => {
    const { validateCouponAction } = await import("@/lib/actions/couponValidate");
    session.ip = "198.18.1.3";
    const before = (await must(admin.from("coupons").select("uses_count").eq("restaurant_id", lanche).eq("code", "TESTE10").single(), "cupom")).uses_count;
    expect(await validateCouponAction(SLUG, "TESTE10", 50)).toMatchObject({ status: "success", discountAmount: 5 });
    expect(await validateCouponAction(SLUG, "NAOEXISTE", 50)).toMatchObject({ status: "error" });
    expect(await validateCouponAction(SLUG, "TESTE10", 10)).toMatchObject({ status: "error" });
    // cupom de OUTRA loja não vale aqui
    expect(await validateCouponAction("loja-z", "TESTE10", 50)).toMatchObject({ status: "error" });
    const after = (await must(admin.from("coupons").select("uses_count").eq("restaurant_id", lanche).eq("code", "TESTE10").single(), "cupom")).uses_count;
    expect(after).toBe(before);
  });

  it("cupom no pedido: repetir a chave não consome o cupom de novo", async () => {
    session.ip = "198.18.1.4";
    const read = async () =>
      (await must(admin.from("coupons").select("uses_count").eq("restaurant_id", lanche).eq("code", "TESTE10").single(), "cupom")).uses_count;
    const before = await read();
    const items = [{ product_id: burger, quantity: 2, addon_ids: [], observation: "" }];
    const a = await order({ idempotencyKey: key("cupom"), customerPhone: phone(901), couponCode: "TESTE10", items });
    const b = await order({ idempotencyKey: key("cupom"), customerPhone: phone(901), couponCode: "TESTE10", items });
    expect(a.status, JSON.stringify(a)).toBe("success");
    expect(b).toEqual(a);
    expect(await read()).toBe(before + 1);
    const row = await must(admin.from("orders").select("total, discount_amount").eq("idempotency_key", key("cupom")).single(), "pedido");
    expect(Number(row.discount_amount)).toBe(5);
    expect(Number(row.total)).toBe(45);
  });

  it("produto de outra loja e tipo 'counter' forjado são recusados", async () => {
    session.ip = "198.18.1.5";
    const zProduct = (await must(admin.from("products").select("id").eq("restaurant_id", lojaZ).limit(1).single(), "produto Z")).id;
    const cross = await order({ idempotencyKey: key("cross"), items: [{ product_id: zProduct, quantity: 1, addon_ids: [], observation: "" }] });
    expect(cross.status).toBe("error");
    expect(await countByKey(key("cross"))).toBe(0);
    const forged = await order({ idempotencyKey: key("forjado"), fulfillmentType: "counter" });
    expect(forged.status).toBe("error");
    expect(await countByKey(key("forjado"))).toBe(0);
  });

  describe("frete por km", () => {
    const delivery = {
      zip: "01001000", street: "Rua Sintética", number: "1", complement: "", neighborhood: "Centro",
      city: "São Paulo", state: "SP", reference: "",
    };

    beforeAll(async () => {
      await ok(
        admin.from("restaurants").update({
          delivery_fee_method: "per_km", delivery_fee: 2, delivery_radius_km: 10, latitude: STORE.lat, longitude: STORE.lng,
        }).eq("id", lanche),
        "frete por km",
      );
    });

    it("distância adulterada no corpo é ignorada: frete = R$ 2/km × distância calculada pelo servidor", async () => {
      session.ip = "198.18.1.6";
      geo.point = { lat: STORE.lat + 0.027, lng: STORE.lng }; // ~3,0 km ao norte
      const result = await order({
        idempotencyKey: key("km"),
        fulfillmentType: "delivery",
        delivery: { ...delivery, distanceKm: 0.1 },
        deliveryDistanceKm: 0.1,
        p_delivery_distance_km: 0.1,
      });
      expect(result.status, JSON.stringify(result)).toBe("success");
      const row = await must(admin.from("orders").select("delivery_fee, delivery_distance_km").eq("idempotency_key", key("km")).single(), "pedido");
      expect(Number(row.delivery_distance_km)).toBeGreaterThan(2.9);
      expect(Number(row.delivery_distance_km)).toBeLessThan(3.1);
      expect(Number(row.delivery_fee)).toBeCloseTo(2 * Number(row.delivery_distance_km), 1);
      expect(Number(row.delivery_fee)).toBeGreaterThan(5.5);
    });

    it("endereço fora do raio é recusado mesmo que o corpo diga 1 km", async () => {
      session.ip = "198.18.1.7";
      geo.point = { lat: STORE.lat + 0.45, lng: STORE.lng }; // ~50 km
      const result = await order({ idempotencyKey: key("km-longe"), fulfillmentType: "delivery", delivery, deliveryDistanceKm: 1 });
      expect(result.status).toBe("error");
      expect(await countByKey(key("km-longe"))).toBe(0);
    });

    it("RPC direta com distância forjada não é caminho: anon recebe permission denied e nada grava", async () => {
      const anon = anonClient();
      const r = await anon.rpc("create_order", {
        p_slug: SLUG, p_customer_name: "x", p_customer_phone: phone(990), p_fulfillment_type: "delivery",
        p_payment_method: "cash", p_items: [{ product_id: burger, quantity: 1, addon_ids: [], observation: "" }],
        p_idempotency_key: key("km-direto"), p_delivery_distance_km: 0.1,
        p_delivery_zip: "01001000", p_delivery_street: "Rua", p_delivery_number: "1", p_delivery_neighborhood: "Centro",
        p_delivery_city: "São Paulo", p_delivery_state: "SP",
      });
      expect(r.error?.message ?? "").toMatch(/permission denied/i);
      expect(await countByKey(key("km-direto"))).toBe(0);
    });
  });

  it("rajada por telefone: o 9º pedido do mesmo telefone (formatos e IPs diferentes) é barrado e não grava", async () => {
    const digits = phone(950);
    const formats = [
      digits, `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`, `${digits.slice(0, 2)} ${digits.slice(2)}`,
      `${digits.slice(0, 2)}-${digits.slice(2, 7)}-${digits.slice(7)}`, `${digits.slice(0, 2)}.${digits.slice(2)}`,
      `${digits.slice(0, 2)} ${digits.slice(2, 3)} ${digits.slice(3, 7)} ${digits.slice(7)}`,
      `${digits.slice(0, 2)} ${digits.slice(2, 7)} ${digits.slice(7)}`, ` ${digits} `, `(${digits.slice(0, 2)})${digits.slice(2)}`,
    ];
    const out = [];
    for (let i = 0; i < formats.length; i++) {
      session.ip = `198.18.2.${10 + i}`;
      out.push(await order({ customerPhone: formats[i], idempotencyKey: key(`fone-${i}`) }));
    }
    expect(out.slice(0, 8).every((r) => r.status === "success"), JSON.stringify(out)).toBe(true);
    expect(out[8]).toEqual({ status: "error", message: expect.stringMatching(/Muitas tentativas/i) });
    expect(await countByKey(key("fone-8"))).toBe(0);
  });

  it("contador de tentativas fora do ar NÃO libera pedido nem cupom (falha fechado)", async () => {
    const { validateCouponAction } = await import("@/lib/actions/couponValidate");
    session.ip = "198.18.3.1";
    faults.rateLimitDown = true;
    try {
      const result = await order({ idempotencyKey: key("contador-fora") });
      expect(result).toEqual({ status: "error", message: expect.stringContaining("Nada foi registrado") });
      expect(await countByKey(key("contador-fora"))).toBe(0);
      expect(await validateCouponAction(SLUG, "TESTE10", 50)).toMatchObject({ status: "error" });
    } finally {
      faults.rateLimitDown = false;
    }
    // contador de volta: o mesmo pedido passa
    expect((await order({ idempotencyKey: key("contador-volta") })).status).toBe("success");
  });

  it("venda de balcão: STAFF da loja vende pela própria sessão (create_counter_order)", async () => {
    const { createCounterOrderAction } = await import("@/lib/actions/counterOrders");
    const staff = clientWithJwt(staffBJwt);
    const current = await staff.rpc("cash_current");
    if (!current.data || (Array.isArray(current.data) && current.data.length === 0)) {
      await ok(staff.rpc("cash_open", { p_opening_amount: 0 }), "abrir caixa");
    }
    session.jwt = staffBJwt;
    try {
      const ok = await createCounterOrderAction({
        customerName: "", customerPhone: "", paymentMethod: "cash", changeFor: null, observation: "",
        items: [{ product_id: refri, quantity: 1, addon_ids: [], observation: "" }] as never,
        idempotencyKey: key("balcao-staff"), couponCode: null,
      });
      expect(ok.status, JSON.stringify(ok)).toBe("success");
    } finally {
      session.jwt = "";
    }
    const row = await must(admin.from("orders").select("restaurant_id, fulfillment_type").eq("idempotency_key", key("balcao-staff")).single(), "venda");
    expect(row).toEqual({ restaurant_id: lanche, fulfillment_type: "counter" });
  });

  it("Loja Z não lê, não altera e não vende na Lanchonete Teste", async () => {
    const { createCounterOrderAction } = await import("@/lib/actions/counterOrders");
    const z = clientWithJwt(ownerZJwt);
    const { data: seen } = await z.from("orders").select("id").eq("restaurant_id", lanche);
    expect(seen ?? []).toHaveLength(0);
    const target = await must(admin.from("orders").select("id, status").eq("idempotency_key", key("online-59")).single(), "pedido");
    const adv = await z.rpc("advance_order_status", { p_order_id: target.id, p_expected_status: target.status });
    expect(adv.error).not.toBeNull();
    const cancel = await z.rpc("cancel_order", { p_order_id: target.id, p_reason: "tentativa de outra loja" });
    expect(cancel.error).not.toBeNull();
    const still = await must(admin.from("orders").select("status").eq("id", target.id).single(), "pedido");
    expect(still.status).toBe(target.status);
    // Venda de balcão do OWNER Z vai para a loja DELE (nunca para a Lanchonete), e sem caixa aberto lá é recusada.
    session.jwt = ownerZJwt;
    try {
      await createCounterOrderAction({
        customerName: "", customerPhone: "", paymentMethod: "cash", changeFor: null, observation: "",
        items: [{ product_id: burger, quantity: 1, addon_ids: [], observation: "" }] as never,
        idempotencyKey: key("balcao-z"), couponCode: null,
      });
    } finally {
      session.jwt = "";
    }
    const { count } = await admin.from("orders").select("id", { count: "exact", head: true }).eq("restaurant_id", lanche).eq("idempotency_key", key("balcao-z"));
    expect(count).toBe(0);
  });

  it("rajada por loja: de origens e telefones diferentes, o limite da loja segura e o excedente não grava", async () => {
    const { ORDER_LIMITS } = await import("@/lib/checkoutGuard");
    const results: { status: string; message?: string }[] = [];
    for (let i = 0; i < ORDER_LIMITS.store.limit + 5; i++) {
      session.ip = `198.19.${Math.floor(i / 200)}.${i % 200}`;
      results.push(await order({ customerPhone: phone(2000 + i), idempotencyKey: key(`loja-${i}`) }));
    }
    const firstRefused = results.findIndex((r) => r.status !== "success");
    expect(firstRefused).toBeGreaterThan(0);
    expect(firstRefused).toBeLessThanOrEqual(ORDER_LIMITS.store.limit);
    expect(results.slice(firstRefused).every((r) => r.status === "error" && /Muitas tentativas/i.test(r.message ?? ""))).toBe(true);
    for (let i = firstRefused; i < results.length; i++) expect(await countByKey(key(`loja-${i}`))).toBe(0);
    // Outra loja não é afetada pelo limite da Lanchonete.
    session.ip = "198.19.9.9";
    const z = await order({
      slug: "loja-z",
      idempotencyKey: key("loja-z-ok"),
      items: [{ product_id: (await must(admin.from("products").select("id").eq("restaurant_id", lojaZ).limit(1).single(), "produto Z")).id, quantity: 1, addon_ids: [], observation: "" }],
    });
    expect(z.status, JSON.stringify(z)).toBe("success");
  }, 120_000);

  it("chamada direta às 4 funções protegidas é recusada para anon e para usuário logado; a vitrine segue pública", async () => {
    const calls = [
      ["create_order", {
        p_slug: SLUG, p_customer_name: "x", p_customer_phone: phone(991), p_fulfillment_type: "pickup", p_payment_method: "cash",
        p_items: [{ product_id: burger, quantity: 1, addon_ids: [], observation: "" }], p_idempotency_key: key("direto"),
      }],
      ["validate_coupon", { p_slug: SLUG, p_code: "TESTE10", p_subtotal: 50 }],
      ["preview_promotion", { p_slug: SLUG, p_subtotal: 50 }],
      ["is_document_eligible", { p_document: "57721566401" }],
    ] as const;
    const ownerA = clientWithJwt(await signIn(USERS.ownerA));
    for (const [who, client] of [["anon", anonClient()], ["OWNER A logado", ownerA], ["STAFF B logado", clientWithJwt(staffBJwt)]] as const) {
      for (const [fn, args] of calls) {
        const r = await client.rpc(fn, args as never);
        expect(r.error?.message ?? "sem erro", `${who} -> ${fn}`).toMatch(/permission denied/i);
      }
    }
    expect(await countByKey(key("direto"))).toBe(0);
    const store = await anonClient().rpc("get_public_restaurant_by_slug", { p_slug: SLUG });
    expect(store.error).toBeNull();
  });
});
