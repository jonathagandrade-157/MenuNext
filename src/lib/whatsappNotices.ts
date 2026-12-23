/**
 * Envio automático dos avisos de status (JON-215) — BASE DESLIGADA, sem envio real. Só existe o remetente SIMULADO;
 * ligar o envio de verdade exige um remetente novo e as decisões de docs/operacao/whatsapp.md.
 * O telefone nunca vai para log.
 */
import { after } from "next/server";
import { callPublicRpc } from "@/lib/publicRpc";
import type { FulfillmentType, OrderStatus } from "./orders";
import { buildOrderNoticeText, buildTrackingUrl, normalizeBrazilPhone } from "./whatsappNotify";

export interface WhatsAppSender {
  send(message: { to: string; text: string }): Promise<{ ok: boolean }>;
}

/** Não fala com serviço nenhum. */
export const simulatedSender: WhatsAppSender = { send: async () => ({ ok: true }) };

/** Só o valor exato "simulado" liga; qualquer outro (ou ausente) deixa desligado. */
export const whatsappNoticesEnabled = () => process.env.WHATSAPP_NOTICES === "simulado";

export type ClaimedNotice = {
  id: string;
  status: OrderStatus;
  order_number: number;
  public_id: string;
  customer_name: string;
  customer_phone: string | null;
  fulfillment_type: FulfillmentType;
  total: number;
  store_name: string;
  store_slug: string;
};

export type NoticeQueue = {
  claim(limit: number): Promise<ClaimedNotice[]>;
  finish(id: string, ok: boolean): Promise<void>;
};

/** Envia o que está na fila. Nunca lança por causa de um aviso: falha volta para a fila (até 3 tentativas). */
export async function dispatchWhatsAppNotices(queue: NoticeQueue, sender: WhatsAppSender, origin: string | undefined, limit = 10) {
  let sent = 0;
  let failed = 0;
  for (const notice of await queue.claim(limit)) {
    let ok = false;
    try {
      const to = normalizeBrazilPhone(notice.customer_phone);
      if (to) {
        const text = buildOrderNoticeText({
          status: notice.status,
          fulfillmentType: notice.fulfillment_type,
          customerName: notice.customer_name,
          storeName: notice.store_name,
          orderNumber: notice.order_number,
          total: Number(notice.total),
          trackingUrl: origin ? buildTrackingUrl(origin, notice.store_slug, notice.public_id) : null,
        });
        ok = (await sender.send({ to, text })).ok;
      }
    } catch {
      ok = false;
    }
    await queue.finish(notice.id, ok);
    if (ok) sent += 1;
    else failed += 1;
  }
  return { sent, failed };
}

const databaseQueue: NoticeQueue = {
  async claim(limit) {
    const { data, error } = await callPublicRpc<ClaimedNotice[]>("claim_whatsapp_notices", { p_limit: limit });
    if (error) throw new Error("claim_whatsapp_notices");
    return data ?? [];
  },
  async finish(id, ok) {
    await callPublicRpc("finish_whatsapp_notice", { p_id: id, p_ok: ok });
  },
};

/**
 * Chame depois de criar ou mudar um pedido: envia DEPOIS da resposta, então falha ou lentidão nunca atrasa o pedido.
 * O link de acompanhamento usa WHATSAPP_NOTICES_ORIGIN (nunca o cabeçalho Host do visitante).
 */
export function dispatchWhatsAppSoon(): void {
  if (!whatsappNoticesEnabled()) return;
  after(async () => {
    try {
      await dispatchWhatsAppNotices(databaseQueue, simulatedSender, process.env.WHATSAPP_NOTICES_ORIGIN);
    } catch {
      console.error("[whatsapp] não foi possível processar a fila de avisos");
    }
  });
}
