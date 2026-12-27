import { describe, expect, it } from "vitest";
import { slugPreview, slugWhileTyping } from "./slugInput";

describe("endereço da loja", () => {
  it("tecla a tecla, o hífen digitado não se perde", () => {
    let field = "";
    for (const key of "minha-loja") field = slugWhileTyping(field + key);
    expect(field).toBe("minha-loja");
  });

  it("acentos, maiúsculas, espaços e símbolos viram o formato do endereço", () => {
    expect(slugWhileTyping("  Pão & Cia ")).toBe("pao-cia-");
    expect(slugPreview("  Pão & Cia ")).toBe("pao-cia");
    expect(slugPreview("--a--")).toBe("a");
  });
});
