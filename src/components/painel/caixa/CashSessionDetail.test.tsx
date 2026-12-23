import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CashSessionDetail } from "./CashSessionDetail";
import type { CashHistoryRow, CashSale, CashSessionTotals } from "@/lib/cash";

const session: CashHistoryRow = {
  id: "s", openedAt: "2026-12-23T12:00:00Z", closedAt: "2026-12-23T20:00:00Z", openedByName: "Ana", closedByName: "Ana",
  openingAmount: 100, countedCash: 131, expectedCash: 131, difference: 0, ordersCount: 2, totalSales: 90, notes: null,
};
const sale = (orderNumber: number, paymentMethod: CashSale["paymentMethod"], total: number, status = "received"): CashSale => ({
  orderId: String(orderNumber), orderNumber, createdAt: "2026-12-23T13:00:00Z", paymentMethod, status, total,
});
// o Pix de 59 foi cancelado DEPOIS do fechamento: o congelado continua contando
const sales = [sale(1, "cash", 31), sale(2, "pix", 59, "cancelled")];
const totals: CashSessionTotals = { orders: 2, total: 90, cash: 31, pix: 59, card: 0 };

const render = (props: { totals: CashSessionTotals | null; sales?: CashSale[] }) =>
  renderToStaticMarkup(createElement(CashSessionDetail, { session, movements: [], sales, ...props })).replace(/\s/g, " ");

describe("CashSessionDetail", () => {
  it("sessão fechada mostra os totais congelados, não a soma da lista", () => {
    const html = render({ totals });
    expect(html).toContain(">R$ 90,00<");
    expect(html).toContain(">R$ 59,00<");
    expect(html).toContain("cancelado"); // a lista continua mostrando o cancelamento
    expect(html).toContain("não alteram");
  });

  it("sem a função de totais (banco sem a migration) soma a lista", () => {
    expect(render({ totals: null })).toContain(">R$ 31,00<");
    expect(render({ totals: null })).not.toContain("não alteram");
  });

  it("avisa quando a lista foi cortada em 500", () => {
    const many = Array.from({ length: 500 }, (_, i) => sale(i + 1, "cash", 1));
    expect(render({ totals, sales: many })).toContain("500 vendas mais recentes");
    expect(render({ totals })).not.toContain("500 vendas mais recentes");
  });
});
