/**
 * Base dos ensaios com o CÓDIGO REAL das Server Actions contra o Supabase LOCAL (supabase start: Postgres, GoTrue,
 * PostgREST e Storage em 127.0.0.1). Nunca aponta para Supabase hospedado: a URL precisa ser loopback.
 *
 * Só liga com HOMOLOG_LOCAL=1, e quem passa URL, chaves e senha é `node scripts/homologacao/local-supabase.mjs
 * integration` (lê `supabase status` e o arquivo local de senha; nada disso é impresso nem versionado).
 *
 * Simulado: só `next/headers` (IP e cookies), `next/cache` e `next/navigation`. O cliente de sessão é o supabase-js
 * real com o JWT emitido pelo GoTrue local para o usuário sintético; `auth.getUser` consulta o GoTrue de verdade.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const enabled = process.env.HOMOLOG_LOCAL === "1";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

export function assertLocalTarget(): void {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    // cai no erro abaixo
  }
  if (!LOOPBACK.has(host)) throw new Error("recusado: o ensaio local só roda contra Supabase em 127.0.0.1/localhost");
  if (!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || !process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.HOMOLOG_LOCAL_PASSWORD) {
    throw new Error("recusado: rode pelo comando `local-supabase.mjs integration` (faltam chaves locais)");
  }
}

/** Estado compartilhado com os mocks (um módulo só por arquivo de teste). */
export const session = { jwt: "", ip: "203.0.113.9" };

/** Falhas injetadas no cliente de servidor (ex.: contador de tentativas fora do ar). */
export const faults = { rateLimitDown: false };

/**
 * Fábrica do mock de `@/lib/supabase/admin`: o cliente real, mas com `rate_limit_hit` derrubável. Só o contador cai;
 * create_order e as demais funções continuam respondendo — é exatamente o cenário em que falhar aberto liberaria pedidos.
 */
export function adminModule(real: typeof import("@/lib/supabase/admin")) {
  return {
    ...real,
    createAdminClient: () => {
      const client = real.createAdminClient();
      const rpc = client.rpc.bind(client);
      return new Proxy(client, {
        get(target, prop, receiver) {
          if (prop !== "rpc") return Reflect.get(target, prop, receiver);
          return (fn: string, args?: Record<string, unknown>) =>
            faults.rateLimitDown && fn === "rate_limit_hit"
              ? Promise.reject(new Error("contador fora do ar (falha injetada no ensaio)"))
              : rpc(fn, args);
        },
      });
    },
  };
}

export const USERS = {
  ownerA: "owner-a@homologacao.invalid",
  staffB: "staff-b@homologacao.invalid",
  ownerZ: "owner-z@homologacao.invalid",
} as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyClient = SupabaseClient<any, "public", any>;

const opts = { auth: { persistSession: false, autoRefreshToken: false } } as const;

export function adminClient(): AnyClient {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, opts);
}

export function anonClient(): AnyClient {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, opts);
}

export function clientWithJwt(jwt: string): AnyClient {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    ...opts,
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
}

/** Login real no GoTrue local; devolve o access token (JWT) do usuário sintético. */
export async function signIn(email: string): Promise<string> {
  const client = anonClient();
  const { data, error } = await client.auth.signInWithPassword({ email, password: process.env.HOMOLOG_LOCAL_PASSWORD! });
  if (error || !data.session) throw new Error(`login local falhou para ${email}: ${error?.message ?? "sem sessão"}`);
  return data.session.access_token;
}

/** Fábrica do mock de `@/lib/supabase/server`: cliente real com o JWT da sessão atual. */
export function serverClientModule() {
  return {
    createClient: async () => {
      const jwt = session.jwt;
      const client = jwt ? clientWithJwt(jwt) : anonClient();
      return {
        auth: {
          // GoTrue real: confere a assinatura e a validade do token
          getUser: async () => (jwt ? client.auth.getUser(jwt) : { data: { user: null }, error: null }),
        },
        rpc: client.rpc.bind(client),
        from: client.from.bind(client),
        storage: client.storage,
      };
    },
  };
}

export function headersModule() {
  return {
    headers: async () => new Headers({ "x-forwarded-for": session.ip, host: "127.0.0.1" }),
    cookies: async () => ({ getAll: () => [], get: () => undefined, set: () => {} }),
  };
}

export function navigationModule() {
  return {
    redirect: (to: string) => {
      throw new Error(`REDIRECT:${to}`);
    },
    notFound: () => {
      throw new Error("NOT_FOUND");
    },
  };
}

/** Escrita sem retorno (update/delete sem select): só exige que não haja erro. */
export async function ok(promise: PromiseLike<{ error: { message: string } | null }>, what: string): Promise<void> {
  const { error } = await promise;
  if (error) throw new Error(`${what}: ${error.message}`);
}

export async function must<T>(
  promise: PromiseLike<{ data: T; error: { message: string } | null }>,
  what: string,
): Promise<NonNullable<T>> {
  const { data, error } = await promise;
  if (error) throw new Error(`${what}: ${error.message}`);
  if (data === null || data === undefined) throw new Error(`${what}: sem dados`);
  return data;
}

/** Sufixo por execução: IPs/telefones/chaves novos a cada rodada (o contador de tentativas é real). */
export const RUN = Date.now().toString(36).slice(-5);

/** Telefone sintético (DDD 11, prefixo 9000) único por rodada. */
export function phone(n: number): string {
  const base = (parseInt(RUN, 36) % 9000) + 1000;
  return `119${String(base).padStart(4, "0")}${String(n).padStart(4, "0")}`;
}
