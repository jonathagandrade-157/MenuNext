import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { MENU_IMPORT_MAX_BYTES, MENU_IMPORT_MAX_ROWS, readMenuBytes, readMenuCsv } from "./menuImport";

const HEADER = "categoria;produto;descricao;preco;grupo;adicional;preco_adicional";
const read = (...lines: string[]) => {
  const result = readMenuCsv([HEADER, ...lines].join("\n"));
  if (!result.ok) throw new Error(result.error);
  return result;
};

describe("cabeçalho e limites", () => {
  it("aceita nomes com acento, maiúscula e espaço, em qualquer ordem", () => {
    const r = readMenuCsv("Preço,Produto,Categoria,Descrição\n\"19,90\",X-Salada,Lanches,Com salada");
    expect(r).toMatchObject({ ok: true, errors: [], products: [{ category: "Lanches", name: "X-Salada", price: 19.9, description: "Com salada" }] });
  });
  it("diz qual coluna falta", () => {
    expect(readMenuCsv("categoria;produto\nA;B")).toEqual({ ok: false, error: expect.stringContaining("preco") });
    expect(readMenuCsv("")).toEqual({ ok: false, error: expect.stringContaining("vazio") });
  });
  it("recusa arquivo com aspas abertas ou linhas demais", () => {
    expect(readMenuCsv(`${HEADER}\nA;"B;;1`)).toEqual({ ok: false, error: expect.stringContaining("linha 2") });
    const many = Array.from({ length: MENU_IMPORT_MAX_ROWS + 1 }, (_, i) => `A;P${i};;1`);
    expect(readMenuCsv([HEADER, ...many].join("\n"))).toEqual({ ok: false, error: expect.stringContaining(String(MENU_IMPORT_MAX_ROWS)) });
  });
});

describe("produtos e adicionais", () => {
  it("junta as linhas do mesmo produto e mantém os grupos", () => {
    const r = read(
      "Lanches;X-Salada;Pão e carne;19,90;Extras;Bacon;3,50",
      "Lanches;X-Salada;;;Extras;Queijo;R$ 2,00",
      "lanches; x-salada ;;19,90;Molhos;Maionese da casa;0",
    );
    expect(r.errors).toEqual([]);
    expect(r.products).toEqual([
      {
        line: 2, category: "Lanches", name: "X-Salada", description: "Pão e carne", price: 19.9,
        groups: [
          { name: "Extras", items: [{ name: "Bacon", price: 3.5 }, { name: "Queijo", price: 2 }] },
          { name: "Molhos", items: [{ name: "Maionese da casa", price: 0 }] },
        ],
      },
    ]);
  });
  it("o adicional pode vir antes da linha com o preço", () => {
    const r = read("A;P;;;G;Item;1", "A;P;;10");
    expect(r.errors).toEqual([]);
    expect(r.products[0]).toMatchObject({ line: 3, price: 10, groups: [{ name: "G", items: [{ name: "Item", price: 1 }] }] });
  });
  it("grupo sem adicional só liga o produto a um grupo; nos dois sentidos dentro do arquivo vale a mesma lista", () => {
    const r = read("A;P;;10;Extras;Bacon;3", "A;Q;;12;Extras", "A;R;;14;Extras;Bacon;3");
    expect(r.errors).toEqual([]);
    expect(r.products.map((p) => p.groups)).toEqual(Array(3).fill([{ name: "Extras", items: [{ name: "Bacon", price: 3 }] }]));
  });
});

describe("linha inválida nunca entra", () => {
  const errorsAt = (r: ReturnType<typeof read>) => r.errors.map((e) => e.line);

  it("produto sem categoria, sem nome ou com preço duvidoso", () => {
    const r = read(";P;;10", "A;;;10", "A;Q;;abc", "A;R;;0", "A;S;;", "A;T;;1000000", "A;OK;;5");
    expect(errorsAt(r)).toEqual([2, 3, 4, 5, 6, 7]);
    expect(r.products.map((p) => p.name)).toEqual(["OK"]);
    expect(r.errors[2].message).toContain("abc");
  });
  it("produto com erro não entra nem pelos adicionais", () => {
    const r = read("A;P;;abc", "A;P;;;G;Item;1");
    expect(errorsAt(r)).toEqual([2, 3]);
    expect(r.products).toEqual([]);
    expect(r.errors[1].message).toContain("linha 2");
  });
  const names = (r: ReturnType<typeof read>) => r.products.map((p) => p.name);

  it("qualquer linha com erro deixa o produto inteiro de fora", () => {
    for (const bad of ["A;P;;;G;SemPreco;", "A;P;;;;SemGrupo;2", "A;P;;;G;;2", "A;P;;;G;Negativo;-1", "A;P;;;G;Bom;2", "A;P"]) {
      const r = read("A;P;;10;G;Bom;1", bad, "A;Q;;5");
      expect([bad, names(r), r.leftOut, errorsAt(r)]).toEqual([bad, ["Q"], ["P"], [3]]);
    }
  });
  it("linha sem categoria segura o produto de mesmo nome; sem nome, o produto da linha de cima", () => {
    for (const bad of [";P;;;G;Dois;2", ";;;;G;Dois;2", "A;;;;G;Dois;2"]) {
      const r = read("A;Q;;5", "A;P;;10;G;Um;1", bad);
      expect([bad, names(r), r.leftOut]).toEqual([bad, ["Q"], ["P"]]);
    }
    // linha de produto sem nome, sem adicional: nada ficaria pela metade
    expect(names(read("A;P;;10", "A;;;7"))).toEqual(["P"]);
  });
  it("a lista de um produto com erro não vale para os outros nem os acusa de lista diferente", () => {
    const quoted = read("A;P;;10;Extras;Bacon;abc", "A;P;;;Extras;Ovo;2", "A;Q;;12;Extras");
    expect(quoted.products.map((p) => [p.name, p.groups])).toEqual([["Q", [{ name: "Extras", items: [] }]]]);
    const listed = read("A;P;;10;Extras;Bacon;abc", "A;P;;;Extras;Ovo;2", "A;R;;14;Extras;Bacon;3", "A;R;;;Extras;Ovo;2");
    expect(listed.products.map((p) => [p.name, p.groups[0].items.length])).toEqual([["R", 2]]);
  });
  it("produto fora por lista diferente não define os outros grupos que trazia", () => {
    const r = read("A;P;;1;X;a;1", "A;Q;;1;X;b;1", "A;Q;;;Y;c;1", "A;R;;1;Y;d;1");
    expect(r.products.map((p) => [p.name, p.groups.map((g) => g.items.map((i) => i.name))])).toEqual([["P", [["a"]]], ["R", [["d"]]]]);
    expect(r.leftOut).toEqual(["Q"]);
  });
  it("não escolhe sozinho entre valores diferentes", () => {
    const r = read("A;P;um;10", "A;P;;11", "A;P;outra;10", "A;P;;;G;I;1", "A;P;;;G;I;2", "A;P;;10");
    expect(errorsAt(r)).toEqual([3, 4, 6, 7]);
    expect(r.products).toEqual([]);
    expect(r.leftOut).toEqual(["P"]);
  });
  it("mesmo nome de grupo com listas diferentes não é misturado", () => {
    const r = read("A;Lanche;;10;Extras;Bacon;3", "A;Pizza;;30;Extras;Borda;8");
    expect(errorsAt(r)).toEqual([3]);
    expect(r.errors[0].message).toContain("Lanche");
    expect(r.products.map((p) => p.name)).toEqual(["Lanche"]);
    expect(r.leftOut).toEqual(["Pizza"]);
  });
  it("respeita o tamanho dos nomes e da descrição", () => {
    const r = read(`${"c".repeat(81)};P;;1`, `A;${"p".repeat(121)};;1`, `A;Q;${"d".repeat(501)};1`, `A;R;;1;${"g".repeat(81)};I;1`);
    expect(errorsAt(r)).toEqual([2, 3, 4, 5]);
    expect(r.products).toEqual([]);
  });
});

describe("o arquivo enviado", () => {
  it("o modelo para baixar não tem erro nenhum", () => {
    const r = readMenuBytes(new Uint8Array(fs.readFileSync("public/modelo-cardapio.csv")));
    if (!r.ok) throw new Error(r.error);
    expect(r.errors).toEqual([]);
    expect(r.products.map((p) => [p.name, p.groups.map((g) => `${g.name}:${g.items.length}`).join()])).toEqual([
      ["Sanduíche da casa", "Extras:2"],
      ["Sanduíche de frango", "Extras:2"],
      ["Suco de laranja 300 ml", ""],
      ["Pudim", ""],
    ]);
  });
  it("junta o acento decomposto (arquivo gerado no Mac) para não repetir o que já existe", () => {
    const r = readMenuBytes(new TextEncoder().encode("categoria;produto;preco\nPa\u0303es;Cafe\u0301;5"));
    expect(r).toMatchObject({ ok: true, products: [{ category: "Pães", name: "Café" }] });
  });
  it("explica quando é uma pasta do Excel ou grande demais", () => {
    expect(readMenuBytes(new Uint8Array([0x50, 0x4b, 3, 4]))).toEqual({ ok: false, error: expect.stringContaining("CSV") });
    expect(readMenuBytes(new Uint8Array(MENU_IMPORT_MAX_BYTES + 1))).toEqual({ ok: false, error: expect.stringContaining("KB") });
  });
});
