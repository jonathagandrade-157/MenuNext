import { describe, expect, it } from "vitest";
import { decodeCsvBytes, parseCsv, parsePriceBR } from "./csv";

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...new TextEncoder().encode(p)] : p)));
const cells = (text: string) => parseCsv(text).rows.map((r) => r.cells);

describe("decodificação do arquivo", () => {
  it("remove o BOM do UTF-8", () => {
    expect(decodeCsvBytes(bytes([0xef, 0xbb, 0xbf], "categoria;produto"))).toBe("categoria;produto");
  });
  it("lê o arquivo do Excel em Windows-1252, com acento, € e aspas curvas", () => {
    expect(decodeCsvBytes(new Uint8Array([0x50, 0xe3, 0x6f, 0x20, 0x93, 0xe7, 0x94, 0x20, 0x80]))).toBe("Pão “ç” €");
  });
});

describe("separação em linhas e campos", () => {
  it("aceita ponto e vírgula ou vírgula, pelo cabeçalho", () => {
    expect(cells("a;b\n1;2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(cells("a,b\n1,2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseCsv("produto;preco\nX;19,90").rows[1].cells).toEqual(["X", "19,90"]);
  });
  it("entre aspas valem o separador, a quebra de linha e a aspa dobrada", () => {
    expect(cells('a;b\n"x; y";"linha 1\nlinha 2 ""forte"""\nz;w')).toEqual([["a", "b"], ["x; y", 'linha 1\nlinha 2 "forte"'], ["z", "w"]]);
  });
  it("numera pela linha física em que o registro começa e pula linhas em branco", () => {
    expect(parseCsv('a;b\r\n"1\r\n1";2\r\n\r\n;\r\n3;4\r\n').rows.map((r) => r.line)).toEqual([1, 2, 6]);
  });
  it("avisa aspas que não fecham", () => {
    expect(parseCsv('a;b\n"x;2\n3;4').unclosedQuoteLine).toBe(2);
    expect(parseCsv("a;b\n1;2").unclosedQuoteLine).toBeNull();
  });
});

describe("preço como se escreve no Brasil", () => {
  it.each([
    ["19,90", 19.9],
    ["R$ 1.234,50", 1234.5],
    ["R$\u00a012", 12],
    ["1.234", 1234],
    ["19.9", 19.9],
    ["1234.50", 1234.5],
    ["0,00", 0],
  ])("%s", (raw, value) => expect(parsePriceBR(raw)).toBe(value));
  it.each(["", "abc", "12,345", "1,234.50", "-5", "10 reais", "1.23,4"])("recusa %j", (raw) => expect(parsePriceBR(raw)).toBeNull());
});
