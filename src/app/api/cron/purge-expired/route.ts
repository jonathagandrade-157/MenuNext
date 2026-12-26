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

  const { data, error } = await createAdminClient().rpc("purge_expired_data");
  if (error || !data) {
    console.error(`[limpeza] falhou: ${error?.code ?? "sem retorno"}`);
    return NextResponse.json({ error: "purge_failed" }, { status: 500 });
  }

  const counts = Object.fromEntries(COUNTS.map((key) => [key, Number((data as Record<string, unknown>)[key]) || 0]));
  console.log(`[limpeza] ${JSON.stringify(counts)}`);
  return NextResponse.json({ ok: true, ...counts });
}
