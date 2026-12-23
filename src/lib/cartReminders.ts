/**
 * Lembrete de carrinho não concluído (JON-216) — BASE DESLIGADA, sem envio real (mesmo remetente simulado da JON-215).
 * O link de volta leva só um código aleatório; telefone nunca vai para o endereço nem para log.
 */
import { after } from "next/server";
import { callPublicRpc } from "@/lib/publicRpc";
import { simulatedSender, type WhatsAppSender } from "./whatsappNotices";
import { normalizeBrazilPhone } from "./whatsappNotify";

/** Só o valor exato "simulado" liga. */
export const cartRemindersEnabled = () => process.env.CART_REMINDERS === "simulado";

/** Referência de custo por lembrete (categoria marketing, fonte de terceiro, NÃO conferida — docs/operacao/carrinho.md). */
export const CART_REMINDER_UNIT_COST_BRL = 0.32;

export type ClaimedReminder = { phone: string; token: string; store_name: string; store_slug: string };

export function buildCartReminderText(storeName: string, slug: string, token: string, origin: string | undefined): string {
  const base = `Olá! Seu pedido na ${storeName} ficou pela metade. Se ainda quiser, é só voltar.`;
  if (!origin) return base;
  const store = `${origin.replace(/\/+$/, "")}/loja/${encodeURIComponent(slug)}`;
  return `${base}\nContinuar: ${store}/sacola\nNão quero mais lembretes: ${store}/lembrete/${encodeURIComponent(token)}`;
}

/** Envia os reservados. Uma tentativa só por carrinho: falha não repete. */
export async function sendCartReminders(reminders: ClaimedReminder[], sender: WhatsAppSender, origin: string | undefined) {
  let sent = 0;
  for (const reminder of reminders) {
    const to = normalizeBrazilPhone(reminder.phone);
    if (!to) continue;
    try {
      const text = buildCartReminderText(reminder.store_name, reminder.store_slug, reminder.token, origin);
      if ((await sender.send({ to, text })).ok) sent += 1;
    } catch {
      // sem repetição: lembrar duas vezes é pior que não lembrar
    }
  }
  return sent;
}

/**
 * Processa a fila depois da resposta. Sem agendador, só roda quando há movimento no checkout — ver
 * docs/operacao/carrinho.md.
 */
export function dispatchCartRemindersSoon(): void {
  if (!cartRemindersEnabled()) return;
  after(async () => {
    const { data, error } = await callPublicRpc<ClaimedReminder[]>("claim_cart_reminders", { p_limit: 10 });
    if (error) return console.error("[carrinho] não foi possível processar os lembretes");
    await sendCartReminders(data ?? [], simulatedSender, process.env.WHATSAPP_NOTICES_ORIGIN);
  });
}
