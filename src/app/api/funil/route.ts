import { isUuid } from "@/lib/courier";
import { isFunnelStep } from "@/lib/funnel";
import { callPublicRpc } from "@/lib/publicRpc";
import { checkIpRateLimit } from "@/lib/rateLimit";
import { readBodyLimited } from "@/lib/readBodyLimited";

/**
 * Contagem anônima do funil (JON-210). Público (é o navegador do cliente que envia): corpo pequeno, limite por IP
 * aqui e teto diário por loja no banco. Sempre 204 — quem envia não precisa saber o que aconteceu.
 */
const MAX_BODY_BYTES = 512;

export async function POST(request: Request) {
  try {
    const text = await readBodyLimited(request, MAX_BODY_BYTES);
    const body = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    if (body && typeof body.slug === "string" && body.slug.length <= 80 && isUuid(body.session) && isFunnelStep(body.step)) {
      const limit = await checkIpRateLimit("funil:ip", { limit: 120, windowSeconds: 600 });
      if (limit.allowed) {
        await callPublicRpc("record_funnel_event", { p_slug: body.slug, p_session: body.session, p_step: body.step });
      }
    }
  } catch {
    // contagem perdida não é erro para o cliente
  }
  return new Response(null, { status: 204 });
}
