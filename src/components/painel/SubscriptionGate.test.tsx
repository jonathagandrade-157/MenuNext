import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SubscriptionGate } from "./SubscriptionGate";
import type { AccessState } from "@/lib/accessState";

vi.mock("next/navigation", () => ({ usePathname: () => "/painel" }));

const render = (props: { accessState: AccessState | null; isOwner: boolean; usesIfood: boolean }) =>
  renderToStaticMarkup(createElement(SubscriptionGate, props as Parameters<typeof SubscriptionGate>[0], "conteúdo do painel"));

describe("SubscriptionGate e o iFood", () => {
  it.each(["overdue", "cancelled", "trial_expired", "blocked"] as const)("bloqueio %s avisa a loja ligada ao iFood", (accessState) => {
    for (const isOwner of [true, false]) {
      expect(render({ accessState, isOwner, usesIfood: true })).toContain("Acompanhe-os no aplicativo do iFood");
    }
  });

  it("loja sem iFood não vê o aviso", () => {
    expect(render({ accessState: "blocked", isOwner: true, usesIfood: false })).not.toContain("iFood");
  });

  it("loja liberada vê o painel, sem aviso", () => {
    const html = render({ accessState: null, isOwner: true, usesIfood: true });
    expect(html).toContain("conteúdo do painel");
    expect(html).not.toContain("iFood");
  });
});
