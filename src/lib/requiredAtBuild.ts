/**
 * JON-123: em produção o pedido do cliente exige o anti-robô (turnstileRequired). Sem as duas chaves, o site publicado
 * recusaria todo pedido; melhor o build parar. Sem imports: é lido pelo next.config.ts.
 */
const KEYS = ["NEXT_PUBLIC_TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY"] as const;

export function assertProductionKeys(env: Record<string, string | undefined>): void {
  if (env.VERCEL_ENV?.trim() !== "production") return;
  const missing = KEYS.filter((name) => !env[name]?.trim());
  if (missing.length === 0) return;
  throw new Error(
    `Build de produção parado: falta ${missing.join(" e ")}. Sem as duas, o pedido pelo site seria recusado. ` +
      "Cadastre em Production e publique de novo (docs/operacao/publicacao-pilha.md, passo 2).",
  );
}
