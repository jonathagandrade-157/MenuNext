import { afterEach, describe, expect, it, vi } from "vitest";
import { checkoutKeyName, discardIdempotencyKey, hasPendingSend, idempotencyKeyFor, scheduleKeyName, tableKeyName } from "./idempotencyStorage";

function fakeStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    key: (i: number) => [...data.keys()][i] ?? null,
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("chave do envio guardada na aba", () => {
  it("é a mesma até ser descartada (resposta perdida, sair e voltar)", () => {
    vi.stubGlobal("window", { sessionStorage: fakeStorage() });
    const first = idempotencyKeyFor("a");
    expect(idempotencyKeyFor("a")).toBe(first);
    discardIdempotencyKey("a");
    expect(idempotencyKeyFor("a")).not.toBe(first);
  });

  it("diz se há envio sem confirmação (o totem precisa apagar mesmo com a sacola vazia)", () => {
    vi.stubGlobal("window", { sessionStorage: fakeStorage() });
    expect(hasPendingSend("loja")).toBe(false);
    idempotencyKeyFor(tableKeyName("loja", "m1"));
    expect(hasPendingSend("loja")).toBe(true);
    expect(hasPendingSend("outra")).toBe(false);
    discardIdempotencyKey(tableKeyName("loja", "m1"));
    expect(hasPendingSend("loja")).toBe(false);
  });

  it("limpar o armazenamento (reinício do totem) descarta a chave", () => {
    const storage = fakeStorage();
    vi.stubGlobal("window", { sessionStorage: storage });
    const first = idempotencyKeyFor("a");
    storage.clear();
    expect(idempotencyKeyFor("a")).not.toBe(first);
  });

  it("sem armazenamento, vale enquanto a página estiver carregada", () => {
    vi.stubGlobal("window", {
      get sessionStorage(): Storage {
        throw new Error("bloqueado");
      },
    });
    const first = idempotencyKeyFor("b");
    expect(idempotencyKeyFor("b")).toBe(first);
    discardIdempotencyKey("b");
    expect(idempotencyKeyFor("b")).not.toBe(first);
  });

  it("cada loja, tipo de envio e mesa tem a sua chave", () => {
    const names = [
      checkoutKeyName("loja"), checkoutKeyName("outra"), scheduleKeyName("loja"),
      tableKeyName("loja", "mesa-1"), tableKeyName("loja", "mesa-2"),
    ];
    expect(new Set(names).size).toBe(names.length);
    // o checkout mantém o nome antigo: um envio pendente continua valendo depois da atualização
    expect(checkoutKeyName("loja")).toBe("menunext-checkout-idem-loja");
    expect(tableKeyName("loja", "AB-1")).toBe(tableKeyName("loja", "ab-1"));
  });
});
