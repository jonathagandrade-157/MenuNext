import { describe, expect, it } from "vitest";
import { friendlyOrderError } from "./orderErrors";

// F06: recusas do banco na venda de balcão chegam ao PDV como mensagem clara, sem detalhe técnico.
describe("friendlyOrderError — caixa (F06)", () => {
  it("caixa fechado (inclusive fechado no meio da venda)", () => {
    const msg = friendlyOrderError('ERROR: cash_not_open (SQLSTATE 55000)');
    expect(msg).toMatch(/caixa está fechado/i);
    expect(msg).not.toMatch(/cash_not_open|SQLSTATE/);
  });
  it("sessão de outra loja", () => {
    expect(friendlyOrderError("cash_session_mismatch")).toMatch(/não pertence ao caixa/i);
  });
});
