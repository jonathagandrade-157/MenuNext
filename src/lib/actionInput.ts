/**
 * Entrada de Server Action (JON-118, controle 14). A ação pode ser chamada por fora da tela, com qualquer coisa: os
 * tipos do TypeScript não valem em execução. Cada ação declara na primeira linha o tipo de cada argumento; texto,
 * lista e profundidade têm teto. Quem manda algo fora disso não está usando a tela: a chamada é recusada antes de
 * qualquer consulta. As regras de negócio (faixas, obrigatoriedade, formato) continuam em cada ação e no banco.
 */
export const INPUT_LIMITS = {
  /** caracteres por texto; o maior campo legítimo é a lista de itens do combo (JSON), muito abaixo disso */
  text: 20_000,
  /** itens por lista, chaves por objeto e campos por formulário */
  list: 500,
  depth: 6,
} as const;

/** "number" aceita NaN: a tela manda NaN para campo mal preenchido e a ação responde com o aviso. */
export type InputKind = "form" | "text" | "text?" | "number" | "number?" | "flag" | "object" | "file";

export class InvalidInputError extends Error {
  constructor() {
    super("Entrada inválida.");
    this.name = "InvalidInputError";
  }
}

function bounded(value: unknown, depth: number): boolean {
  if (value === null || value === undefined || typeof value === "boolean" || typeof value === "number") return true;
  if (typeof value === "string") return value.length <= INPUT_LIMITS.text;
  if (typeof value !== "object" || depth >= INPUT_LIMITS.depth) return false;
  if (value instanceof Blob) return true; // arquivo: o tamanho é o do corpo da requisição (next.config)
  const items = Array.isArray(value) ? value : Object.entries(value).flat();
  return items.length <= INPUT_LIMITS.list * 2 && items.every((item) => bounded(item, depth + 1));
}

function isForm(value: unknown): value is FormData {
  const form = value as Partial<FormData> | null;
  return typeof form?.get === "function" && typeof form.entries === "function";
}

function matches(value: unknown, kind: InputKind): boolean {
  switch (kind) {
    case "form": {
      if (!isForm(value)) return false;
      const entries = [...value.entries()];
      return entries.length <= INPUT_LIMITS.list && entries.every(([name, item]) => bounded(name, 0) && bounded(item, 0));
    }
    case "text":
      return typeof value === "string" && bounded(value, 0);
    case "text?":
      return value === null || value === undefined || matches(value, "text");
    case "number":
      return typeof value === "number";
    case "number?":
      return value === null || value === undefined || typeof value === "number";
    case "flag":
      return typeof value === "boolean";
    case "object":
      return typeof value === "object" && value !== null && !Array.isArray(value) && bounded(value, 0);
    case "file":
      return value instanceof Blob;
  }
}

export function requireInput(...args: [value: unknown, kind: InputKind][]): void {
  if (!args.every(([value, kind]) => matches(value, kind))) throw new InvalidInputError();
}
