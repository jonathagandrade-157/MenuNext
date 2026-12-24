import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PaymentSplitCard } from "./PaymentSplitCard";
import type { PaymentSplit } from "@/lib/dashboard";

const none = { count: 0, revenue: 0 };
const render = (split: Partial<PaymentSplit>) =>
  renderToStaticMarkup(createElement(PaymentSplitCard, { split: { pix: none, cash: none, card: none, tab: none, ifood: none, ...split } }));
const percents = (html: string) => [...html.matchAll(/>(\d+)(?:<!-- -->)?%</g)].map((m) => Number(m[1]));

describe("PaymentSplitCard", () => {
  it("dia só com venda paga no iFood não aparece como vazio", () => {
    const html = render({ ifood: { count: 2, revenue: 50 } });
    expect(html).not.toContain("Nenhum pedido hoje");
    expect(percents(html)).toContain(100);
  });

  it("dia misto soma 100%", () => {
    const html = render({ pix: { count: 1, revenue: 10 }, ifood: { count: 3, revenue: 60 } });
    expect(percents(html).reduce((a, b) => a + b, 0)).toBe(100);
  });
});
