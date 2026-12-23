/**
 * Webhook do Asaas — eventos de pagamento da ASSINATURA do lojista (nunca
 * confundir com o Pix do checkout dos clientes finais, que não usa
 * webhook nenhum). Chamada server-to-server pelo Asaas, sem sessão de
 * usuário — por isso a autorização é por token (header `asaas-access-token`,
 * o mesmo valor salvo em /master/assinaturas), nunca por auth.uid().
 *
 * Toda a lógica (token, conferência do pagamento na API do Asaas, aplicação no
 * banco) está em src/lib/asaasWebhookHandler.ts, onde é testada.
 */
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAsaasPayment, isAsaasConfigured } from "@/lib/asaas";
import { handleAsaasWebhook } from "@/lib/asaasWebhookHandler";
import { reportBillingFailure, reportWebhookOutcome } from "@/lib/billingAlert";
import { ipLimitKey, pickClientIp } from "@/lib/clientIp";
import { localRateLimitHit, localRateLimitReached } from "@/lib/localRateLimit";
import { readJsonLimited } from "@/lib/readBodyLimited";
import { BILLING_WEBHOOK_MAX_BODY, WEBHOOK_FAILURE_RULE } from "@/lib/webhookLimits";

export async function POST(request: Request) {
  // IP não identificado não é barrado: juntaria o Asaas e um robô no mesmo contador.
  const ip = pickClientIp(request.headers.get("x-forwarded-for"), request.headers.get("x-real-ip"));
  const bucket = ip === "unknown" ? null : `webhook-asaas:${ipLimitKey(ip)}`;
  const blocked = bucket ? localRateLimitReached(bucket, WEBHOOK_FAILURE_RULE) : null;
  if (blocked && !blocked.allowed) {
    reportBillingFailure("webhook-asaas", "too_many_failures", "warning");
    return NextResponse.json({ error: "too_many_requests" }, { status: 429, headers: { "Retry-After": String(blocked.retryAfterSeconds) } });
  }

  const supabase = await createClient();
  const result = await handleAsaasWebhook(request.headers.get("asaas-access-token"), () => readJsonLimited(request, BILLING_WEBHOOK_MAX_BODY), {
    rpc: (fn, args) => supabase.rpc(fn, args),
    getPayment: getAsaasPayment,
    asaasConfigured: isAsaasConfigured(),
  });
  if (bucket && result.status === 401) localRateLimitHit(bucket, WEBHOOK_FAILURE_RULE);
  reportWebhookOutcome("webhook-asaas", result);
  return NextResponse.json(result.body, { status: result.status });
}
