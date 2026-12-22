import { describe, expect, it } from "vitest";
import { averageRating, cleanComment, friendlyReviewError, isValidRating } from "./reviews";

describe("avaliação do pedido", () => {
  it("aceita só nota inteira de 1 a 5", () => {
    expect([1, 5].every(isValidRating)).toBe(true);
    expect([0, 6, 4.5, "5", null].some(isValidRating)).toBe(false);
  });

  it("limpa controle e mantém o texto como veio (quem escapa é a tela)", () => {
    expect(cleanComment("  <b>ótimo</b>\u0000\u0007\nvolto  ")).toBe("<b>ótimo</b>\nvolto");
  });

  it("calcula a média com uma casa e explica os erros", () => {
    expect(averageRating([])).toBeNull();
    expect(averageRating([{ rating: 5 }, { rating: 4 }, { rating: 4 }])).toBe(4.3);
    expect(friendlyReviewError("already_reviewed")).toContain("já foi avaliado");
  });
});
