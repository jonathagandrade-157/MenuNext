import { describe, expect, it } from "vitest";
import { cepDigits, formatCepInput, isCompleteCep, fieldAfterCepLookup } from "./cep";

describe("formatCepInput", () => {
  it("formata dígitos como 00000-000 conforme o usuário digita", () => {
    expect(formatCepInput("0")).toBe("0");
    expect(formatCepInput("01310")).toBe("01310");
    expect(formatCepInput("01310100")).toBe("01310-100");
  });

  it("ignora caracteres não numéricos", () => {
    expect(formatCepInput("01310-100")).toBe("01310-100");
    expect(formatCepInput("abc01310100xyz")).toBe("01310-100");
  });

  it("nunca ultrapassa 8 dígitos", () => {
    expect(formatCepInput("013101009999")).toBe("01310-100");
  });
});

describe("cepDigits", () => {
  it("retorna só os dígitos, sem máscara", () => {
    expect(cepDigits("01310-100")).toBe("01310100");
  });
});

describe("isCompleteCep", () => {
  it("verdadeiro só com exatamente 8 dígitos", () => {
    expect(isCompleteCep("01310-100")).toBe(true);
    expect(isCompleteCep("01310100")).toBe(true);
    expect(isCompleteCep("01310")).toBe(false);
    expect(isCompleteCep("")).toBe(false);
  });
});

describe("campo depois da busca do CEP", () => {
  it("o que o CEP traz vale", () => {
    expect(fieldAfterCepLookup({ found: "Rua Nova", current: "Rua do Celular", previousFromCep: "" })).toBe("Rua Nova");
  });
  it("CEP sem rua não apaga o que a pessoa ou o celular preencheu", () => {
    expect(fieldAfterCepLookup({ found: "", current: "Rua do Celular", previousFromCep: "" })).toBe("Rua do Celular");
    expect(fieldAfterCepLookup({ found: "", current: "Rua Digitada", previousFromCep: "Rua Antiga" })).toBe("Rua Digitada");
  });
  it("rua que veio do CEP anterior não fica sobrando no novo", () => {
    expect(fieldAfterCepLookup({ found: "", current: "Rua Antiga", previousFromCep: "Rua Antiga" })).toBe("");
  });
});
