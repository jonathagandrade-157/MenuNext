import { describe, expect, it } from "vitest";
import { INPUT_LIMITS, InvalidInputError, requireInput, type InputKind } from "./actionInput";

const ok = (value: unknown, kind: InputKind) => {
  try {
    requireInput([value, kind]);
    return true;
  } catch (error) {
    if (error instanceof InvalidInputError) return false;
    throw error;
  }
};

const form = (entries: [string, string | Blob][]) => {
  const data = new FormData();
  for (const [name, value] of entries) data.append(name, value);
  return data;
};

describe("entrada de Server Action", () => {
  it.each<[InputKind, unknown]>([
    ["text", ""], ["text", "a".repeat(INPUT_LIMITS.text)], ["text?", null], ["number", 0], ["number", Number.NaN], ["number?", null],
    ["flag", false], ["object", { items: [{ quantity: 2, addon_ids: [] }], couponCode: null }], ["file", new Blob(["x"])],
    ["form", form([["name", "Lanche"], ["image", new Blob(["x".repeat(50_000)])]])],
  ])("aceita %s", (kind, value) => {
    expect(ok(value, kind)).toBe(true);
  });

  it.each<[InputKind, unknown]>([
    ["text", null], ["text", 5], ["text", "a".repeat(INPUT_LIMITS.text + 1)], ["text?", {}], ["number", "5"], ["number?", []],
    ["flag", "true"], ["object", null], ["object", []], ["object", { a: "a".repeat(INPUT_LIMITS.text + 1) }],
    ["object", { items: new Array(INPUT_LIMITS.list * 3).fill(1) }], ["object", { a: { b: { c: { d: { e: { f: { g: 1 } } } } } } }],
    ["file", "x"], ["form", undefined], ["form", {}], ["form", form([["name", "a".repeat(INPUT_LIMITS.text + 1)]])],
    ["form", form(Array.from({ length: INPUT_LIMITS.list + 1 }, () => ["campo", "1"] as [string, string]))],
  ])("recusa %s fora do tipo ou do tamanho (%#)", (kind, value) => {
    expect(ok(value, kind)).toBe(false);
  });
});
