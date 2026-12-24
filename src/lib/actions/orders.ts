"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import type { CreateOrderItemPayload } from "@/lib/checkout";
import type { Order } from "@/lib/orders";
import { STATUS_CONFLICT_MESSAGE, friendlyOrderError } from "@/lib/orderErrors";
import { resolveDeliveryDistanceForOrder } from "@/lib/actions/delivery-quote";
import { checkIpRateLimit, getClientIp, limitDeniedMessage } from "@/lib/rateLimit";
import { CHECKOUT_LIMIT_OPTIONS, ORDER_LIMITS, buildOrderLimits, enforceLimits } from "@/lib/checkoutGuard";
import { callPublicRpc } from "@/lib/publicRpc";
import { dispatchCartRemindersSoon } from "@/lib/cartReminders";
import { dispatchWhatsAppSoon, whatsappNoticesEnabled } from "@/lib/whatsappNotices";
import { isValidOrderShape } from "@/lib/checkoutInput";
import { humanTokenError } from "@/lib/humanCheck";
import { isLoyaltyToken } from "@/lib/loyalty";
import { isMissingFunctionError } from "@/lib/checkoutQuote";
import { getPublicOrder } from "@/lib/store";

export type SubmitOrderDeliveryInput = {
  zip: string;
  street: string;
  number: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
  reference: string;
};

export type SubmitOrderInput = {
  slug: string;
  customerName: string;
  customerPhone: string;
  fulfillmentType: "delivery" | "pickup";
  delivery: SubmitOrderDeliveryInput | null;
  paymentMethod: "pix" | "cash" | "card";
  changeFor: number | null;
  observation: string;
  items: CreateOrderItemPayload[];
  idempotencyKey: string;
  couponCode: string | null;
  /** Token do desafio anti-robô (Turnstile). Obrigatório só quando a verificação está ligada no servidor. */
  captchaToken?: string | null;
  /** JON-207: código aleatório do aparelho e se o benefício deve ser usado. */
  loyalty?: { token: string; redeem: boolean } | null;
  /** JON-215: o cliente marcou que quer os avisos por WhatsApp. */
  whatsappOptIn?: boolean;
  /** TOTAL-CHECKOUT: total que a tela está mostrando; se o banco chegar a outro, nada é criado. */
  expectedTotal?: number | null;
};

export type SubmitOrderResult =
  | { status: "success"; publicId: string; orderNumber: number }
  /** O total mudou desde que a tela foi montada: nada foi criado, o cliente confirma o novo. */
  | { status: "total_changed" }
  /** A chave deste envio já tinha um pedido diferente do enviado agora (resposta anterior perdida). */
  | { status: "already_placed"; publicId: string; orderNumber: number; fulfillmentType: string; total: number }
  | { status: "error"; message: string };

type CheckoutOrderRow = {
  public_id: string;
  order_number: number;
  fulfillment_type: string;
  total: number | string;
  differs: boolean;
};

/**
 * Cria o pedido — guest checkout, sem login. Chamada diretamente do client
 * component do checkout (Server Action comum, não presa a um <form
 * action>). Toda a validação/segurança real acontece na RPC create_order
 * (SECURITY DEFINER): esta função só traduz o retorno para algo seguro de
 * mostrar ao cliente, nunca confia em nada calculado no navegador.
 */
export async function submitOrderAction(input: SubmitOrderInput): Promise<SubmitOrderResult> {
  // Server Action é chamável por qualquer um com o corpo que quiser: o tipo do TypeScript não vale em tempo de
  // execução. Venda de balcão ("counter") NUNCA entra por aqui; ela tem caminho próprio, só para membros.
  if (input?.fulfillmentType !== "delivery" && input?.fulfillmentType !== "pickup") {
    return { status: "error", message: friendlyOrderError("invalid_fulfillment_type") };
  }
  // Formato e tamanhos máximos, antes de gastar limite ou banco (corpo forjado nunca chega ao create_order).
  if (!isValidOrderShape(input)) {
    return { status: "error", message: "Não foi possível finalizar o pedido. Revise os dados e tente novamente." };
  }

  // Freia pedidos falsos em massa por IP (cliente real faz 1 ou 2; limites em ORDER_LIMITS). Falha FECHADO: se o
  // contador estiver fora do ar, o pedido é recusado (nada gravado) em vez de passar sem limite.
  const limit = await checkIpRateLimit("pedido:ip", ORDER_LIMITS.ip, CHECKOUT_LIMIT_OPTIONS);
  if (!limit.allowed) return { status: "error", message: limitDeniedMessage(limit) };

  // Anti-robô (desligado sem as chaves do Turnstile): ANTES dos limites por loja/telefone e de qualquer chamada ao
  // banco, para robô sem token não gastar limite de loja nem tocar create_order. Token é de uso único; o cliente
  // gera outro a cada tentativa.
  const human = await humanTokenError(input.captchaToken, "pedido", { requiredWhereMandatory: true });
  if (human) return { status: "error", message: human };

  // Limites por loja, por IP + loja e por telefone (o por IP acima já passou). create_order só é executável pelo
  // servidor (pendente 20261212090000): este é o ÚNICO caminho público até ela, então estes limites não se contornam.
  const storeLimits = await enforceLimits(
    buildOrderLimits({ slug: input.slug, ip: await getClientIp(), phone: input.customerPhone }),
    CHECKOUT_LIMIT_OPTIONS,
  );
  if (!storeLimits.allowed) return { status: "error", message: limitDeniedMessage(storeLimits) };

  // Frete por distância (Fase 4.1.1): a distância é calculada aqui, no
  // servidor Next.js (geocoding server-side, nunca no navegador) — só
  // quando a loja realmente precisa dela (raio configurado ou método "por
  // km"; ver resolveDeliveryDistanceForOrder). create_order continua sendo
  // a autoridade final: ela recalcula o frete e valida o raio de novo a
  // partir da distância recebida, nunca de um valor de frete vindo do
  // cliente (que nunca existiu como parâmetro nesta RPC).
  const expectedTotal = typeof input.expectedTotal === "number" && Number.isFinite(input.expectedTotal) ? input.expectedTotal : null;
  let distanceKm: number | null = null;
  let distanceFailure: string | null = null;
  if (input.fulfillmentType === "delivery" && input.delivery) {
    const distanceResult = await resolveDeliveryDistanceForOrder(input.slug, input.delivery);
    if (distanceResult.ok) distanceKm = distanceResult.distanceKm;
    // Se a tela já tinha um total, a cotação não precisou da distância (bairro com taxa própria): o banco decide.
    else if (expectedTotal === null) return { status: "error", message: distanceResult.message };
    else distanceFailure = distanceResult.message;
  }

  // JON-207: com o cartão de fidelidade do aparelho, a mesma criação passa pelo invólucro que vincula/abate.
  const loyalty = input.loyalty && isLoyaltyToken(input.loyalty.token) ? input.loyalty : null;
  const args = {
    p_slug: input.slug,
    p_customer_name: input.customerName,
    p_customer_phone: input.customerPhone,
    p_fulfillment_type: input.fulfillmentType,
    p_payment_method: input.paymentMethod,
    p_items: input.items,
    p_idempotency_key: input.idempotencyKey,
    p_delivery_zip: input.delivery?.zip || null,
    p_delivery_street: input.delivery?.street || null,
    p_delivery_number: input.delivery?.number || null,
    p_delivery_complement: input.delivery?.complement || null,
    p_delivery_neighborhood: input.delivery?.neighborhood || null,
    p_delivery_city: input.delivery?.city || null,
    p_delivery_state: input.delivery?.state || null,
    p_delivery_reference: input.delivery?.reference || null,
    p_change_for: input.changeFor,
    p_observation: input.observation || null,
    p_delivery_distance_km: distanceKm,
    p_coupon_code: input.couponCode,
  };

  let row: CheckoutOrderRow | undefined;
  let error: { message: string } | null = null;
  let legacy = expectedTotal === null;
  if (!legacy) {
    const response = await callPublicRpc<CheckoutOrderRow[]>("create_checkout_order", {
      p_expected_total: expectedTotal,
      p_order: args,
      p_loyalty_token: loyalty?.token ?? null,
      p_redeem: loyalty?.redeem === true,
    });
    legacy = response.error !== null && isMissingFunctionError(response.error.message);
    row = response.data?.[0];
    error = response.error;
  }
  // Banco sem a migration da cotação: cria como antes; a tela não mostrou total de entrega fechado.
  if (legacy) {
    const response = await callPublicRpc<{ public_id: string; order_number: number }[]>(
      loyalty ? "create_loyalty_order" : "create_order",
      { ...(loyalty ? { p_token: loyalty.token, p_redeem: loyalty.redeem === true } : {}), ...args },
    );
    error = response.error;
    const created = response.data?.[0];
    row = created && { ...created, ...(await storedFulfillment(input, created.public_id)) };
  }

  if (error?.message.includes("total_changed")) return { status: "total_changed" };
  if (error?.message.includes("invalid_distance") && distanceFailure) return { status: "error", message: distanceFailure };
  if (error) return { status: "error", message: friendlyOrderError(error.message) };

  if (!row) {
    return { status: "error", message: "Não foi possível finalizar o pedido. Seus itens continuam na sacola. Tente novamente." };
  }
  if (row.differs) {
    return {
      status: "already_placed",
      publicId: row.public_id,
      orderNumber: row.order_number,
      fulfillmentType: row.fulfillment_type,
      total: Number(row.total),
    };
  }

  // JON-215: consentimento registrado depois de criado; se falhar, o pedido vale do mesmo jeito.
  if (input.whatsappOptIn === true && whatsappNoticesEnabled()) {
    await callPublicRpc("set_whatsapp_opt_in", { p_public_id: row.public_id });
    dispatchWhatsAppSoon();
  }

  dispatchCartRemindersSoon(); // JON-216

  return { status: "success", publicId: row.public_id, orderNumber: row.order_number };
}

/** Sem a função nova, confere ao menos a modalidade que ficou gravada (chave já usada devolve o pedido antigo). */
async function storedFulfillment(input: SubmitOrderInput, publicId: string) {
  const stored = await getPublicOrder(await createClient(), input.slug, publicId).catch(() => null);
  return {
    fulfillment_type: stored?.fulfillment_type ?? input.fulfillmentType,
    total: stored?.total ?? 0,
    differs: stored !== null && stored.fulfillment_type !== input.fulfillmentType,
  };
}

export type AdvanceOrderStatusResult =
  | { status: "success"; order: Order }
  /** F12: outro operador (ou outra tela) já mudou o pedido; a tela deve recarregar antes de tentar de novo. */
  | { status: "conflict"; message: string; currentStatus: string | null }
  | { status: "error"; message: string };

function friendlyAdvanceStatusError(message: string): string {
  const normalized = message.toLowerCase();
  if (normalized.includes("not_authenticated") || normalized.includes("not_authorized")) {
    return "Você não tem permissão para operar este pedido.";
  }
  if (normalized.includes("order_not_found")) return "Pedido não encontrado.";
  if (normalized.includes("invalid_transition")) {
    return "Este pedido já está numa etapa final e não pode avançar mais.";
  }
  if (normalized.includes("invalid_expected_status")) return "Não foi possível identificar a etapa do pedido. Atualize a tela.";
  return "Não foi possível atualizar o status do pedido. Tente novamente.";
}

/**
 * Avança o pedido UM passo na esteira (Fase 3.4) — nunca aceita o status de
 * destino do cliente, a RPC advance_order_status calcula o próximo passo a
 * partir do status atual real no banco (trava de linha `for update`).
 *
 * F12: `expectedStatus` é o status que a TELA mostrava quando o operador clicou. O banco só avança se o pedido
 * ainda estiver nele; senão responde `status_conflict` (com o status atual) e nada muda — assim um clique numa
 * tela desatualizada, ou dois operadores ao mesmo tempo, nunca avançam o pedido além do que a pessoa viu.
 * Usada por Kanban, KDS e histórico — nunca um `UPDATE orders SET status = ...` direto do cliente.
 */
export async function advanceOrderStatusAction(orderId: string, expectedStatus: string): Promise<AdvanceOrderStatusResult> {
  const supabase = await createClient();

  const { data, error } = await supabase.rpc("advance_order_status", {
    p_order_id: orderId,
    p_expected_status: expectedStatus,
  });
  if (error && error.message.toLowerCase().includes("status_conflict")) {
    return { status: "conflict", message: STATUS_CONFLICT_MESSAGE, currentStatus: error.details || null };
  }
  if (error) return { status: "error", message: friendlyAdvanceStatusError(error.message) };
  if (!data) return { status: "error", message: "Pedido não encontrado." };

  revalidatePath("/painel/pedidos");
  dispatchWhatsAppSoon();
  return {
    status: "success",
    order: {
      ...data,
      subtotal: Number(data.subtotal),
      delivery_fee: Number(data.delivery_fee),
      total: Number(data.total),
      change_for: data.change_for === null ? null : Number(data.change_for),
    } as Order,
  };
}

export type CancelOrderResult = { status: "success"; order: Order } | { status: "error"; message: string };

function friendlyCancelOrderError(message: string): string {
  const normalized = message.toLowerCase();
  if (normalized.includes("not_authenticated") || normalized.includes("not_authorized")) {
    return "Você não tem permissão para cancelar este pedido.";
  }
  if (normalized.includes("order_not_found")) return "Pedido não encontrado.";
  if (normalized.includes("invalid_transition")) {
    return "Este pedido já está entregue, retirado ou cancelado e não pode mais ser cancelado.";
  }
  if (normalized.includes("invalid_reason") || normalized.includes("reason_too_long")) {
    return "Informe um motivo de cancelamento válido.";
  }
  return "Não foi possível cancelar o pedido. Tente novamente.";
}

/**
 * Cancela o pedido (Fase 4.1) — mesmo padrão de segurança de
 * advanceOrderStatusAction: a RPC cancel_order (SECURITY DEFINER) é quem
 * decide se a transição é permitida (nunca aceita um pedido já
 * entregue/retirado/cancelado) e quem grava quem/quando/por quê em
 * order_status_history. Nenhum estorno automático acontece aqui — fora de
 * escopo desta fase.
 */
export async function cancelOrderAction(orderId: string, reason: string): Promise<CancelOrderResult> {
  const supabase = await createClient();

  const { data, error } = await supabase.rpc("cancel_order", { p_order_id: orderId, p_reason: reason });
  if (error) return { status: "error", message: friendlyCancelOrderError(error.message) };
  if (!data) return { status: "error", message: "Pedido não encontrado." };

  revalidatePath("/painel/pedidos");
  dispatchWhatsAppSoon();
  return {
    status: "success",
    order: {
      ...data,
      subtotal: Number(data.subtotal),
      delivery_fee: Number(data.delivery_fee),
      total: Number(data.total),
      change_for: data.change_for === null ? null : Number(data.change_for),
    } as Order,
  };
}
