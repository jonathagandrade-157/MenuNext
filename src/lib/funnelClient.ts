import type { FunnelStep } from "@/lib/funnel";

/**
 * Registra uma etapa do funil (JON-210) uma vez por aba e por loja. O código é aleatório, fica só na aba
 * (sessionStorage) e é diferente em cada loja. Sem armazenamento ou sem rede, simplesmente não conta.
 */
export function trackFunnel(slug: string, step: FunnelStep): void {
  try {
    const key = `menunext-funil-${slug}`;
    const saved = JSON.parse(window.sessionStorage.getItem(key) ?? "null") as { id: string; sent: string[] } | null;
    const state = saved ?? { id: crypto.randomUUID(), sent: [] };
    if (state.sent.includes(step)) return;
    state.sent.push(step);
    window.sessionStorage.setItem(key, JSON.stringify(state));
    void fetch("/api/funil", {
      method: "POST",
      keepalive: true,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ slug, session: state.id, step }),
    }).catch(() => {});
  } catch {
    // modo privado, navegador antigo: a contagem nunca atrapalha o pedido
  }
}
