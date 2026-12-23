import { describe, expect, it } from "vitest";
import { TABLE_CONTEXT_TTL_MS, buildTableUrl, friendlyTableError, parseTableContext, summarizeBill } from "./tables";

const CODE = "2f1c9a52-6f0e-4d39-9a53-6a3f1b2c4d5e";

describe("mesa lembrada no celular", () => {
  const now = 1_800_000_000_000;

  it("vale por algumas horas e depois é esquecida", () => {
    const raw = JSON.stringify({ code: CODE, label: "3", at: now });
    expect(parseTableContext(raw, now + 1000)?.label).toBe("3");
    expect(parseTableContext(raw, now + TABLE_CONTEXT_TTL_MS + 1)).toBeNull();
    expect(parseTableContext(raw, now - 1000)).toBeNull();
  });

  it("o totem não expira", () => {
    const raw = JSON.stringify({ code: CODE, label: "Totem", at: now, kiosk: true });
    expect(parseTableContext(raw, now + TABLE_CONTEXT_TTL_MS * 100)?.kiosk).toBe(true);
  });

  it("ignora conteúdo estragado ou forjado", () => {
    expect(parseTableContext("{", now)).toBeNull();
    expect(parseTableContext(JSON.stringify({ code: "3", label: "3", at: now }), now)).toBeNull();
    expect(parseTableContext(null, now)).toBeNull();
  });
});

describe("conta da mesa", () => {
  it("cobra só o que não foi cancelado e conta o que ainda está na cozinha", () => {
    const order = (status: "received" | "ready" | "picked_up" | "cancelled", total: number, n: number) => ({ id: `${n}`, order_number: n, status, total });
    expect(summarizeBill([order("picked_up", 10.1, 1), order("ready", 20.2, 2), order("cancelled", 99, 3)])).toEqual({ total: 30.3, openOrders: 0 });
    expect(summarizeBill([order("received", 5, 1)]).openOrders).toBe(1);
  });
});

describe("endereço do QR e mensagens", () => {
  it("monta o endereço da mesa sem barra duplicada", () => {
    expect(buildTableUrl("https://exemplo.test/", "loja", CODE)).toBe(`https://exemplo.test/loja/loja/mesa/${CODE}`);
  });

  it("explica o caixa fechado", () => {
    expect(friendlyTableError("cash_not_open")).toContain("Abra o caixa");
  });
});
