/**
 * Webhook de pedidos do iFood (JON-218). Só funciona com IFOOD_INTEGRATION=simulado e IFOOD_WEBHOOK_SECRET; sem isso
 * responde 503. A autorização é a assinatura do corpo (X-IFood-Signature). Regras em src/lib/ifoodWebhook.ts.
 */
import { NextResponse } from "next/server";
import { handleIfoodWebhook, IFOOD_MAX_BODY } from "@/lib/ifoodWebhook";
import { callPublicRpc } from "@/lib/publicRpc";
import { readBodyLimited } from "@/lib/readBodyLimited";

export async function POST(request: Request) {
  const raw = await readBodyLimited(request, IFOOD_MAX_BODY);
  if (raw === null) return NextResponse.json({ error: "too_large" }, { status: 413 });
  const result = await handleIfoodWebhook(raw, request.headers.get("x-ifood-signature"), {
    enabled: process.env.IFOOD_INTEGRATION === "simulado",
    secret: process.env.IFOOD_WEBHOOK_SECRET || null,
    apply: (args) => callPublicRpc<string>("apply_ifood_event", args),
  });
  return NextResponse.json(result.body, { status: result.status });
}
