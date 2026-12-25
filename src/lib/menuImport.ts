/**
 * Cardápio por planilha: transforma as linhas do CSV em produtos com seus grupos de adicionais, com o erro de cada
 * linha em linguagem simples. Uma linha é um produto, um adicional de um produto, ou os dois juntos. Produto com
 * qualquer linha com erro fica inteiro de fora: se entrasse sem um adicional, o reenvio o trataria como existente e
 * nunca o completaria. O que já existe na loja é decidido no banco (função import_menu), não aqui.
 */
import { decodeCsvBytes, parseCsv, parsePriceBR } from "./csv";
import { CATEGORY_NAME_MAX_LENGTH } from "./categories";
import { PRODUCT_DESCRIPTION_MAX_LENGTH, PRODUCT_NAME_MAX_LENGTH } from "./products";

export const MENU_IMPORT_MAX_BYTES = 512 * 1024;
export const MENU_IMPORT_MAX_ROWS = 1000;
const MAX_PRICE = 99999.99;
const ADDON_NAME_MAX_LENGTH = 80;
const MAX_GROUPS_PER_PRODUCT = 10;
const MAX_ITEMS_PER_GROUP = 30;

export type ImportAddon = { name: string; price: number };
export type ImportGroup = { name: string; items: ImportAddon[] };
export type ImportProduct = {
  line: number;
  category: string;
  name: string;
  description: string | null;
  price: number;
  groups: ImportGroup[];
};
export type RowError = { line: number; message: string };
export type MenuFile =
  | { ok: true; products: ImportProduct[]; errors: RowError[]; leftOut: string[] }
  | { ok: false; error: string };

const COLUMNS = {
  category: ["categoria"],
  name: ["produto", "nome", "nome_do_produto"],
  description: ["descricao"],
  price: ["preco", "valor"],
  group: ["grupo", "grupo_de_adicionais", "grupo_adicional"],
  addon: ["adicional"],
  addonPrice: ["preco_adicional", "preco_do_adicional", "valor_adicional"],
} as const;
type Column = keyof typeof COLUMNS;

const clean = (value: string) => value.replace(/\s+/g, " ").trim();
const key = (value: string) => value.toLocaleLowerCase("pt-BR");
const headerKey = (value: string) => key(clean(value)).normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ /g, "_");

type Row = { line: number } & Record<Column, string>;

function price(raw: string, label: string): number | string {
  const value = parsePriceBR(raw);
  if (value === null) return `${label} "${raw}" não foi entendido. Use, por exemplo, 19,90.`;
  if (value > MAX_PRICE) return `${label} "${raw}" é alto demais.`;
  return value;
}

/** O que a função import_menu devolve: na prévia, o que faria; na gravação, o que fez. */
export type MenuImportResult = {
  created: { line: number; category: string; name: string; price: number }[];
  existing: { line: number; category: string; name: string }[];
  categories: number;
  groups: number;
  addons: number;
  reused_groups: string[];
  /** Produtos que ficaram de fora por citar um grupo sem lista que a loja não tem. */
  missing_groups: { line: number; name: string; group: string }[];
};
export type MenuImportState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | { status: "preview" | "done"; result: MenuImportResult; errors: RowError[]; leftOut: string[] };

export function readMenuBytes(bytes: Uint8Array): MenuFile {
  if (bytes.length > MENU_IMPORT_MAX_BYTES) {
    return { ok: false, error: `O arquivo passa de ${MENU_IMPORT_MAX_BYTES / 1024} KB. Divida em arquivos menores.` };
  }
  // .xlsx e .ods são arquivos compactados (começam com "PK"): ler como texto daria lixo.
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    return { ok: false, error: "Este é um arquivo de planilha, não um CSV. No Excel: Salvar como > CSV UTF-8." };
  }
  return readMenuCsv(decodeCsvBytes(bytes).normalize("NFC"));
}

export function readMenuCsv(text: string): MenuFile {
  const { rows, unclosedQuoteLine } = parseCsv(text);
  if (rows.length === 0) return { ok: false, error: "O arquivo está vazio." };
  if (unclosedQuoteLine) return { ok: false, error: `Há aspas abertas e não fechadas na linha ${unclosedQuoteLine}.` };

  const header = rows[0].cells.map(headerKey);
  const at = Object.fromEntries(
    (Object.keys(COLUMNS) as Column[]).map((c) => [c, header.findIndex((h) => (COLUMNS[c] as readonly string[]).includes(h))])
  ) as Record<Column, number>;
  const missing = (["category", "name", "price"] as const).filter((c) => at[c] < 0).map((c) => COLUMNS[c][0]);
  if (missing.length) {
    return { ok: false, error: `Falta a coluna ${missing.join(", ")} na primeira linha. Baixe o modelo para conferir.` };
  }
  if (rows.length - 1 > MENU_IMPORT_MAX_ROWS) {
    return { ok: false, error: `O arquivo passa de ${MENU_IMPORT_MAX_ROWS} linhas. Divida em arquivos menores.` };
  }

  const errors: RowError[] = [];
  const fail = (line: number, message: string) => errors.push({ line, message });

  // 1) junta as linhas por produto; linha com erro que não dá para atribuir marca o produto que ficaria pela metade
  const byProduct = new Map<string, Row[]>();
  const broken = new Set<string>();
  const brokenNames = new Set<string>();
  let previous = "";
  for (const { line, cells } of rows.slice(1)) {
    const row = { line } as Row;
    for (const c of Object.keys(COLUMNS) as Column[]) row[c] = at[c] < 0 ? "" : clean(cells[at[c]] ?? "");
    const badCategory = !row.category ? "Informe a categoria."
      : row.category.length > CATEGORY_NAME_MAX_LENGTH ? `A categoria passa de ${CATEGORY_NAME_MAX_LENGTH} letras.`
      : null;
    if (badCategory || !row.name) {
      fail(line, badCategory ?? "Informe o nome do produto.");
      if (row.name) brokenNames.add(key(row.name));
      // sem nome, mas com adicional: é continuação do produto da linha de cima
      else if (row.group || row.addon || row.addonPrice) broken.add(previous);
    } else if (row.name.length > PRODUCT_NAME_MAX_LENGTH) fail(line, `O nome do produto passa de ${PRODUCT_NAME_MAX_LENGTH} letras.`);
    else {
      const id = key(`${row.category}\n${row.name}`);
      byProduct.set(id, [...(byProduct.get(id) ?? []), row]);
      previous = id;
    }
  }

  // 2) cada produto: a primeira linha com preço o define; o resto acrescenta grupos e adicionais
  const products: ImportProduct[] = [];
  const groupLines = new Map<ImportGroup, number>();
  const leftOut: string[] = [];
  for (const [id, list] of byProduct) {
    const main = list.find((r) => r.price);
    if (!main) {
      for (const r of list) fail(r.line, `"${r.name}" não tem nenhuma linha com preço.`);
      leftOut.push(list[0].name);
      continue;
    }
    const errorsBefore = errors.length;
    const value = price(main.price, "O preço");
    const problem =
      typeof value === "string" ? value
      : value <= 0 ? "O preço do produto precisa ser maior que zero."
      : main.description.length > PRODUCT_DESCRIPTION_MAX_LENGTH ? `A descrição passa de ${PRODUCT_DESCRIPTION_MAX_LENGTH} letras.`
      : null;
    if (problem) {
      for (const r of list) fail(r.line, r === main ? problem : `Este produto tem erro na linha ${main.line}.`);
      leftOut.push(main.name);
      continue;
    }
    const product: ImportProduct = {
      line: main.line, category: main.category, name: main.name, description: main.description || null, price: value as number, groups: [],
    };

    for (const r of list) {
      if (r !== main) {
        if (r.price && parsePriceBR(r.price) !== product.price) {
          fail(r.line, `"${r.name}" já tem outro preço na linha ${main.line}.`);
          continue;
        }
        if (r.description && product.description && r.description !== product.description) {
          fail(r.line, `"${r.name}" já tem outra descrição neste arquivo.`);
          continue;
        }
        product.description ??= r.description || null;
        if (!r.group && !r.addon && !r.addonPrice) {
          fail(r.line, `"${r.name}" está repetido (já está na linha ${main.line}).`);
          continue;
        }
      }
      if (!r.group && !r.addon && !r.addonPrice) continue;
      if (!r.group) { fail(r.line, "Informe o grupo do adicional (ex.: Extras)."); continue; }
      if (r.group.length > ADDON_NAME_MAX_LENGTH) { fail(r.line, `O nome do grupo passa de ${ADDON_NAME_MAX_LENGTH} letras.`); continue; }
      if (!r.addon && r.addonPrice) { fail(r.line, "Há preço de adicional sem o nome do adicional."); continue; }
      if (r.addon.length > ADDON_NAME_MAX_LENGTH) { fail(r.line, `O nome do adicional passa de ${ADDON_NAME_MAX_LENGTH} letras.`); continue; }
      if (r.addon && !r.addonPrice) { fail(r.line, `Informe o preço de "${r.addon}" (use 0 se for grátis).`); continue; }
      const extra = r.addon ? price(r.addonPrice, "O preço do adicional") : 0;
      if (typeof extra === "string") { fail(r.line, extra); continue; }

      let group = product.groups.find((g) => key(g.name) === key(r.group));
      if (!group) {
        if (product.groups.length >= MAX_GROUPS_PER_PRODUCT) { fail(r.line, `Use até ${MAX_GROUPS_PER_PRODUCT} grupos por produto.`); continue; }
        group = { name: r.group, items: [] };
        product.groups.push(group);
        groupLines.set(group, r.line);
      }
      if (!r.addon) continue;
      const existing = group.items.find((i) => key(i.name) === key(r.addon));
      if (existing) {
        if (existing.price !== extra) fail(r.line, `"${r.addon}" aparece com dois preços no grupo "${r.group}".`);
      } else if (group.items.length >= MAX_ITEMS_PER_GROUP) {
        fail(r.line, `Use até ${MAX_ITEMS_PER_GROUP} adicionais por grupo.`);
      } else group.items.push({ name: r.addon, price: extra });
    }
    if (errors.length > errorsBefore || broken.has(id) || brokenNames.has(key(main.name))) leftOut.push(main.name);
    else products.push(product);
  }

  // 3) o mesmo nome de grupo é um grupo só na loja: todas as listas dele precisam ser iguais
  products.sort((a, b) => a.line - b.line);
  const signature = (items: ImportAddon[]) => items.map((i) => `${key(i.name)}=${i.price}`).sort().join("|");
  const groups = new Map<string, { items: ImportAddon[]; product: string }>();
  const accepted = products.filter((product) => {
    const listed = product.groups.filter((group) => group.items.length > 0);
    const clashes = listed.filter((group) => {
      const first = groups.get(key(group.name));
      return first !== undefined && signature(first.items) !== signature(group.items);
    });
    for (const group of clashes) {
      fail(groupLines.get(group)!, `O grupo "${group.name}" já apareceu em "${groups.get(key(group.name))!.product}" com outra lista. Use outro nome de grupo ou repita a mesma lista.`);
    }
    if (clashes.length > 0) {
      leftOut.push(product.name);
      return false;
    }
    for (const group of listed) {
      if (!groups.has(key(group.name))) groups.set(key(group.name), { items: group.items, product: product.name });
    }
    return true;
  });
  for (const product of accepted) {
    for (const group of product.groups) group.items = groups.get(key(group.name))?.items ?? [];
  }

  errors.sort((a, b) => a.line - b.line);
  return { ok: true, products: accepted, errors, leftOut };
}
