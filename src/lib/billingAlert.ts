/**
 * Alertas de cobrança: webhooks e conciliação que falharam viram log e aviso no Sentry, para ninguém descobrir pelo
 * lojista bloqueado. Só saem códigos fixos, contagens e o nome do provedor: nunca token, corpo, id de cobrança,
 * mensagem de erro do banco ou IP. Um endpoint público não pode servir para inundar o Sentry: cada tipo de alerta sai
 * no máximo uma vez a cada 10 minutos por instância.
 */
import * as Sentry from "@sentry/nextjs";
import { localRateLimitHit } from "@/lib/localRateLimit";

export type BillingAlertSource = "webhook-asaas" | "webhook-mercadopago" | "conciliacao";
type Level = "error" | "warning";

const ALERT_RULE = { limit: 1, windowSeconds: 600 };
/** Resultados do banco em que o evento chegou mas não pôde ser aplicado: alguém precisa olhar. */
const SUSPICIOUS_RESULTS = new Set(["unmatched", "customer_mismatch", "reference_mismatch", "payment_mismatch", "value_mismatch"]);
const SAFE_CODE = /^[a-z_]{1,60}$/;

export function reportBillingFailure(source: BillingAlertSource, code: string, level: Level, counts: Record<string, number> = {}): void {
  const safeCode = SAFE_CODE.test(code) ? code : "desconhecido";
  if (!localRateLimitHit(`alerta-cobranca:${source}:${safeCode}`, ALERT_RULE).allowed) return;
  const line = `[cobranca] ${source}: ${safeCode}`;
  if (level === "error") console.error(line, counts);
  else console.warn(line, counts);
  try {
    Sentry.captureMessage(line, { level, tags: { area: "cobranca", origem: source, codigo: safeCode }, extra: counts, fingerprint: ["cobranca", source, safeCode] });
  } catch {
    // o alerta nunca pode derrubar o webhook
  }
}

/** Decide, pela resposta que o webhook vai dar, se há algo a avisar. */
export function reportWebhookOutcome(source: BillingAlertSource, response: { status: number; body: Record<string, unknown> }): void {
  const { status, body } = response;
  if (status >= 400) {
    reportBillingFailure(source, String(body.error ?? "erro"), status >= 500 ? "error" : "warning");
  } else if (body.result === "unverified") {
    reportBillingFailure(source, String(body.reason ?? "unverified"), body.reason === "cannot_verify" ? "error" : "warning");
  } else if (typeof body.result === "string" && SUSPICIOUS_RESULTS.has(body.result)) {
    reportBillingFailure(source, body.result, "warning");
  }
}
