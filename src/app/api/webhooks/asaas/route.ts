/**
 * Webhook do Asaas — eventos de pagamento da ASSINATURA do lojista (nunca
 * confundir com o Pix do checkout dos clientes finais, que não usa
 * webhook nenhum). Chamada server-to-server pelo Asaas, sem sessão de
 * usuário — por isso a autorização é por token (header `asaas-access-token`,
 * o mesmo valor salvo em /master/assinaturas), nunca por auth.uid().
 *
 * Toda a lógica (token, conferência do pagamento na API do Asaas, aplicação no
 * banco) está em src/lib/asaasWebhookHandler.ts, onde é testada.
 *
 * As funções do banco só são executáveis pelo servidor (service_role); o token
 * continua sendo conferido por elas. O limite por IP é folgado (2 por segundo em
 * média) porque o provedor reenvia em sequência e uma recusa pausa a fila dele.
 */
import { NextResponse } from "next/server";
import { createAdminClient, isAdminConfigured } from "@/lib/supabase/admin";
import { checkIpRateLimit } from "@/lib/rateLimit";
import { getAsaasPayment, isAsaasConfigured } from "@/lib/asaas";
import { handleAsaasWebhook } from "@/lib/asaasWebhookHandler";

const IP_LIMIT = { limit: 1200, windowSeconds: 600 };

export async function POST(request: Request) {
  const limit = await checkIpRateLimit("webhook-asaas:ip", IP_LIMIT);
  if (!limit.allowed) {
    return NextResponse.json({ error: "too_many_requests" }, { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } });
  }
  // 503 faz o provedor reenviar depois: sem a chave nada é conferido nem aplicado.
  if (!isAdminConfigured()) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  const supabase = createAdminClient();
  const result = await handleAsaasWebhook(request.headers.get("asaas-access-token"), () => request.json(), {
    rpc: (fn, args) => supabase.rpc(fn, args),
    getPayment: getAsaasPayment,
    asaasConfigured: isAsaasConfigured(),
  });
  return NextResponse.json(result.body, { status: result.status });
}
