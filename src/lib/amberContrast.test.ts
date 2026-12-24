import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/** PEDIDO-UNICO (D): texto âmbar precisa de 4,5:1. Ícones decorativos podem continuar no âmbar claro. */
const css = readFileSync("src/app/globals.css", "utf8");
const token = (name: string) => css.match(new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})`, "i"))![1];
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const over = (top: number[], alpha: number, base: number[]) => top.map((v, i) => Math.round(v * alpha + base[i] * (1 - alpha)));
const luminance = (color: number[]) =>
  color
    .map((v) => v / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a: number[], b: number[]) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

/** Linhas em que o âmbar pinta só um ícone (sem texto). */
const ICON_ONLY: Record<string, RegExp> = {
  "src/app/onboarding/loja-pronta/page.tsx": /CircleDashed/,
  "src/components/loja/ReviewForm.tsx": /<Star/,
  "src/components/painel/produtos/ProdutosClient.tsx": /<Star|hover:text-amber-strong/,
  "src/components/painel/caixa/CashSessionBar.tsx": /h-9 w-9/,
  "src/components/painel/clientes/ClientesView.tsx": /<StatTile/,
  "src/components/painel/usuarios/UsuariosClient.tsx": /icon: Mail/,
  "src/components/painel/pagamentos/PagamentosForm.tsx": /<MethodIcon/,
  "src/components/painel/pedidos/KanbanBoard.tsx": /tint: "bg-amber\/10 text-amber-strong"/,
};

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name)) : /\.tsx$/.test(entry.name) && !/\.test\./.test(entry.name) ? [join(dir, entry.name)] : [],
  );
}

describe("âmbar legível", () => {
  it("amber-ink passa de 4,5:1 sobre os fundos âmbar usados, no branco e no fundo da página", () => {
    const ink = rgb(token("amber-ink"));
    const amber = rgb(token("amber"));
    for (const base of [rgb("#ffffff"), rgb(token("surface")), rgb(token("surface-subdued"))]) {
      for (const alpha of [0, 0.1, 0.15, 0.2]) expect(contrast(ink, over(amber, alpha, base))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("texto sobre âmbar cheio é escuro, não branco", () => {
    expect(contrast(rgb(token("graphite")), rgb(token("amber")))).toBeGreaterThanOrEqual(4.5);
  });

  it("nenhum texto usa o âmbar claro nem branco sobre âmbar", () => {
    const offenders = files("src").flatMap((file) => {
      const path = relative(".", file);
      return readFileSync(file, "utf8")
        .split("\n")
        .map((line, index) => ({ line, at: `${path}:${index + 1}` }))
        .filter(({ line }) => /text-amber(-strong)?(?![-\w])/.test(line) || /bg-amber (text-white)/.test(line))
        .filter(({ line }) => !ICON_ONLY[path]?.test(line) || /bg-amber text-white/.test(line))
        .map(({ at }) => at);
    });
    expect(offenders).toEqual([]);
  });
});
