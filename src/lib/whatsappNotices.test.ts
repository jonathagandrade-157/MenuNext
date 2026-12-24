import { describe, expect, it, vi } from "vitest";
import { dispatchWhatsAppNotices, whatsappNoticesEnabled, type ClaimedNotice, type NoticeQueue } from "./whatsappNotices";

const notice = (over: Partial<ClaimedNotice> = {}): ClaimedNotice => ({
  id: "n1",
  status: "ready",
  order_number: 7,
  public_id: "abc",
  customer_name: "Ana Silva",
  customer_phone: "(11) 98888-7777",
  fulfillment_type: "pickup",
  total: 30,
  store_name: "Loja",
  store_slug: "loja",
  ...over,
});

function queueOf(...notices: ClaimedNotice[]) {
  const finish = vi.fn<NoticeQueue["finish"]>(async () => {});
  return { queue: { claim: async () => notices, finish } satisfies NoticeQueue, finish };
}

describe("avisos automáticos (remetente simulado)", () => {
  it("monta a mensagem do status e marca como enviado", async () => {
    const { queue, finish } = queueOf(notice());
    const send = vi.fn(async () => ({ ok: true }));
    expect(await dispatchWhatsAppNotices(queue, { send }, "https://exemplo.invalid")).toEqual({ sent: 1, failed: 0 });
    expect(send).toHaveBeenCalledWith({
      to: "5511988887777",
      text: "Olá, Ana! Seu pedido #7 na Loja está pronto para retirada.\nAcompanhe: https://exemplo.invalid/loja/loja/pedido/abc/rastreamento",
    });
    expect(finish).toHaveBeenCalledWith("n1", true);
  });

  it("falha de um não derruba os outros e nada de telefone em log", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { queue, finish } = queueOf(notice(), notice({ id: "n2" }), notice({ id: "n3", customer_phone: "123" }));
    let calls = 0;
    const send = vi.fn(async () => {
      if (++calls === 1) throw new Error("provedor fora 11988887777");
      return { ok: true };
    });
    expect(await dispatchWhatsAppNotices(queue, { send }, undefined)).toEqual({ sent: 1, failed: 2 });
    expect(finish.mock.calls).toEqual([["n1", false], ["n2", true], ["n3", false]]);
    expect(send).toHaveBeenCalledTimes(2); // telefone inválido nem chega ao remetente
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("desligado por padrão", () => {
    vi.stubEnv("WHATSAPP_NOTICES", "");
    expect(whatsappNoticesEnabled()).toBe(false);
    vi.stubEnv("WHATSAPP_NOTICES", "true");
    expect(whatsappNoticesEnabled()).toBe(false);
    vi.stubEnv("WHATSAPP_NOTICES", "simulado");
    expect(whatsappNoticesEnabled()).toBe(true);
    vi.unstubAllEnvs();
  });
});
