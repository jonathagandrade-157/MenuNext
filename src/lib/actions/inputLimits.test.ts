import { readFileSync } from "node:fs";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { ACTIONS } from "@/lib/actionInventory";
import { INPUT_LIMITS, InvalidInputError } from "@/lib/actionInput";

// JON-118, controle 14: toda Server Action pode ser chamada com qualquer coisa. Para cada ação do inventário:
// entrada de tipo errado ou gigante é recusada (InvalidInputError ou resposta da própria ação), sem quebrar em outro
// ponto, e nada desproporcional chega ao banco.

const h = vi.hoisted(() => ({ sent: [] as { to: string; payload: unknown }[] }));

const restaurant = { id: "11111111-1111-4111-8111-111111111111", slug: "loja-a", name: "Loja", status: "active",
  onboarding_completed: true, onboarding_step: 7, logo_path: null, cover_path: null, payment_pix: true, payment_cash: true,
  payment_card: true, service_delivery: true, service_pickup: true };

const record = (to: string, payload: unknown) => h.sent.push({ to, payload });

function query(table: string) {
  const row = table === "restaurants" ? restaurant : table === "restaurant_members" ? { role: "OWNER" } : { id: "x1" };
  const builder: object = new Proxy({}, {
    get(_target, key: string) {
      if (key === "then") return (resolve: (value: unknown) => unknown) => resolve({ data: [row], error: null, count: 0 });
      if (key === "maybeSingle" || key === "single") return async () => ({ data: row, error: null });
      return (...args: unknown[]) => {
        if (key === "insert" || key === "update" || key === "upsert") record(`${key} ${table}`, args[0]);
        return builder;
      };
    },
  });
  return builder;
}

function client() {
  return {
    auth: {
      getUser: async () => ({ data: { user: { id: "u1", email: "dono@homologacao.invalid", user_metadata: {} } }, error: null }),
      getSession: async () => ({ data: { session: null }, error: null }),
      updateUser: async (payload: unknown) => (record("auth.updateUser", payload), { data: {}, error: null }),
      signUp: async (payload: unknown) => (record("auth.signUp", payload), { data: { session: null }, error: { message: "x" } }),
      signInWithPassword: async (payload: unknown) => (record("auth.signIn", payload), { data: {}, error: { message: "x" } }),
      resetPasswordForEmail: async (payload: unknown) => (record("auth.reset", payload), { error: null }),
      signOut: async () => ({ error: null }),
      mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal2", nextLevel: "aal2" }, error: null }) },
    },
    from: query,
    rpc: async (fn: string, args: unknown) => {
      if (fn === "get_my_access_state") return { data: null, error: null };
      record(`rpc ${fn}`, args);
      return { data: fn === "is_platform_admin" ? true : [{}], error: null };
    },
    storage: { from: () => ({ upload: async (path: string) => (record("storage", path), { error: null }), remove: async () => ({ error: null }), getPublicUrl: () => ({ data: { publicUrl: "" } }) }) },
  };
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => client(), isAdminConfigured: () => true }));
vi.mock("@/lib/publicRpc", () => ({ callPublicRpc: async (name: string, args: unknown) => (record(`publico ${name}`, args), { data: [{}], error: null }) }));
vi.mock("@/lib/rateLimit", () => ({
  checkIpRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
  checkRateLimit: async (_s: string, identifier: string) => (record("limite", identifier), { allowed: true, retryAfterSeconds: 0 }),
  hashIdentifier: () => "hash",
  getClientIp: async () => "203.0.113.9",
  tooManyAttemptsMessage: () => "aguarde",
  limitDeniedMessage: () => "aguarde",
  limitUnavailableMessage: () => "aguarde",
}));
vi.mock("@/lib/humanCheck", () => ({ humanCheckError: async () => null, humanTokenError: async () => null }));
vi.mock("@/lib/masterGuard", () => ({ assertMasterMfa: async () => {}, assertMasterNetwork: async () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {}, getAll: () => [] }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`REDIRECT:${to}`); },
  notFound: () => { throw new Error("REDIRECT:404"); },
}));

const HUGE = "9".repeat(200_000);

/** Formulário de verdade com todos os campos que o arquivo da ação lê. */
function form(file: string, value: string) {
  const source = readFileSync(new URL(`./${file}.ts`, import.meta.url), "utf8");
  const names = new Set([...source.matchAll(/(?:get|getAll|has)\(\s*"([^"]+)"/g), ...source.matchAll(/(?:str|num|text|field|parse\w+)\(\s*formData,\s*"([^"]+)"/g)].map((m) => m[1]));
  const data = new FormData();
  for (const name of names.size ? names : ["campo"]) data.set(name, value);
  return data;
}
const deep = { slug: HUGE, publicId: HUGE, items: Array.from({ length: 5_000 }, () => ({ product_id: HUGE, quantity: 1e12, addon_ids: [HUGE], observation: HUGE })), customerName: HUGE, customerPhone: HUGE, observation: HUGE, couponCode: HUGE };

const shapes = (file: string): [string, unknown[]][] => [
  ["sem argumentos", []],
  ["nulos", [null, null, null, null]],
  ["tipos trocados", [123, {}, [], true]],
  ["textos gigantes", [HUGE, HUGE, HUGE, HUGE]],
  ["números absurdos", [Number.POSITIVE_INFINITY, Number.NaN, -1e300, 1e300]],
  ["formulário gigante", [{ status: "idle" }, form(file, HUGE)]],
  ["formulário gigante sem estado", [form(file, HUGE)]],
  ["formulário vazio", [{ status: "idle" }, new FormData()]],
  ["objeto gigante", [deep, deep, deep]],
];

function oversize(value: unknown, path = "", depth = 0): string | null {
  if (depth > 8) return null;
  if (typeof value === "string") return value.length > INPUT_LIMITS.text ? `${path}: texto de ${value.length}` : null;
  if (Array.isArray(value) && value.length > INPUT_LIMITS.list) return `${path}: lista de ${value.length}`;
  if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      const found = oversize(item, `${path}.${key}`, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

async function problems(id: string): Promise<string[]> {
  const [file, name] = id.split(":");
  const action = ((await import(`./${file}.ts`)) as Record<string, (...args: unknown[]) => unknown>)[name];
  const found: string[] = [];
  for (const [label, args] of shapes(file)) {
    h.sent.length = 0;
    try {
      await action(...args);
    } catch (error) {
      if (error instanceof InvalidInputError) continue;
      const message = (error as Error).message;
      if (!message.startsWith("REDIRECT:")) found.push(`${label}: exceção ${message.slice(0, 90)}`);
    }
    for (const { to, payload } of h.sent) {
      const big = oversize(payload);
      if (big) found.push(`${label}: ${to} ${big.slice(0, 90)}`);
    }
  }
  return found;
}

const all = Object.entries(ACTIONS).flatMap(([file, classes]) => Object.values(classes).flat().map((name) => `${file}:${name}`));

beforeEach(() => {
  h.sent.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("entrada das Server Actions", () => {
  it.each(all)("%s recusa o que não serve sem quebrar", async (id) => {
    expect(await problems(id)).toEqual([]);
  });
});

describe("declaração de entrada", () => {
  it.each(all)("%s declara o tipo dos argumentos antes de qualquer outra coisa", (id) => {
    const [file, name] = id.split(":");
    const source = readFileSync(new URL(`./${file}.ts`, import.meta.url), "utf8");
    const from = source.indexOf(`export async function ${name}(`);
    const signature = source.slice(from, source.indexOf("\n", source.indexOf("{\n", source.indexOf(")", from))));
    // sem parâmetros (além do estado anterior) não há o que declarar
    if (signature.includes(`${name}()`)) return;
    const body = source.slice(from).split(/\{\r?\n/).slice(1).join("{\n");
    expect(body.trimStart().startsWith("requireInput(")).toBe(true);
  });
});
