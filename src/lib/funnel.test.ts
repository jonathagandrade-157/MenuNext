import { describe, expect, it } from "vitest";
import { funnelShare, isFunnelStep, isOutOfAreaMessage } from "./funnel";
import { friendlyOrderError } from "./orderErrors";

describe("funil", () => {
  it("só aceita etapas conhecidas", () => {
    expect(isFunnelStep("visit")).toBe(true);
    expect(isFunnelStep("admin")).toBe(false);
    expect(isFunnelStep(null)).toBe(false);
  });

  it("reconhece fora da área pela mensagem que o cliente vê", () => {
    expect(isOutOfAreaMessage(friendlyOrderError("address_out_of_range"))).toBe(true);
    expect(isOutOfAreaMessage("Não foi possível calcular o frete para este endereço.")).toBe(false);
  });

  it("percentual sobre visitas", () => {
    expect(funnelShare(2, 3)).toBe(67);
    expect(funnelShare(0, 0)).toBe(0);
  });
});
