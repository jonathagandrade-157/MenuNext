const TIMEOUT_MS = 2000;
const CACHE_MS = 15_000;

let last: { at: number; down: boolean } | null = null;

/**
 * O serviço de contas está fora do ar? Usado para avisar ANTES de a pessoa digitar CPF e senha.
 * Só responde "sim" com sinal claro (conexão recusada, endereço inexistente ou erro 5xx). Lentidão não conta:
 * esconder o formulário por engano é pior do que mostrar um erro depois.
 */
export async function isAuthServiceDown(now: number = Date.now()): Promise<boolean> {
  if (last && now - last.at < CACHE_MS) return last.down;
  const down = await probe();
  last = { at: now, down };
  return down;
}

async function probe(): Promise<boolean> {
  try {
    const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/health`, {
      headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "" },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return response.status >= 500;
  } catch (error) {
    return !(error instanceof Error && error.name === "TimeoutError");
  }
}

export function resetAuthHealthCache() {
  last = null;
}
