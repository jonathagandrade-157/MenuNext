/**
 * JON-224: limpeza diária dos dados vencidos, em todas as lojas. O que é apagado e os prazos vivem na função
 * `purge_expired_data` (docs/operacao/limpeza.md). Proteção igual à de billing-reconcile: exige
 * `Authorization: Bearer <CRON_SECRET>` e falha fechado sem o segredo. Responde e registra só quantidades.
 */
import { NextResponse } from "next/server";
import { safeEqual } from "@/lib/safeEqual";
import { createAdminClient, isAdminConfigured } from "@/lib/supabase/admin";

export const maxDuration = 60;

const COUNTS = ["cart_phones", "cart_reminders", "funnel_events", "rate_limits"] as const;
// Lote por chamada ao banco (cada uma é uma transação) e teto por execução; o que sobrar sai na próxima.
const BATCH_SIZE = 5000;
const MAX_ROUNDS = 20;
const TIME_BUDGET_MS = 40_000;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) {
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }
  if (!safeEqual(request.headers.get("authorization"), `Bearer ${secret}`)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!isAdminConfigured()) {
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }

  const admin = createAdminClient();
  const deadline = Date.now() + TIME_BUDGET_MS;
  const totals = { cart_phones: 0, cart_reminders: 0, funnel_events: 0, rate_limits: 0 };
  let more = true;
  for (let round = 0; more && round < MAX_ROUNDS && Date.now() < deadline; round += 1) {
    const { data, error } = await admin.rpc("purge_expired_data", { p_limit: BATCH_SIZE });
    if (error || !data) {
      console.error(`[limpeza] falhou: ${error?.code ?? "sem retorno"}`);
      return NextResponse.json({ error: "purge_failed" }, { status: 500 });
    }
    const counts = data as Record<string, unknown>;
    for (const key of COUNTS) totals[key] += Number(counts[key]) || 0;
    more = COUNTS.some((key) => Number(counts[key]) >= BATCH_SIZE);
  }

  const summary = { ...totals, more };
  console.log(`[limpeza] ${JSON.stringify(summary)}`);
  return NextResponse.json({ ok: true, ...summary });
}
