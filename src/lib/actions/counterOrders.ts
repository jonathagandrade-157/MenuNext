"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getMyRestaurant, redirectIfBlocked } from "@/lib/tenant";
import { getPublicProductDetail, type PublicProductDetail } from "@/lib/store";
import { getPublicAssetUrl } from "@/lib/storage/assets";
import { friendlyOrderError } from "@/lib/orderErrors";
import { getCurrentCashSession } from "@/lib/cash";
import { callPublicRpc, CHECKOUT_UNAVAILABLE } from "@/lib/publicRpc";
import { isValidItemsShape } from "@/lib/checkoutInput";
import { loadHalfOptions, type HalfOptions } from "@/lib/halfAndHalf";
import type { PromotionPreview } from "@/lib/actions/promotionPreview";
import type { CreateOrderItemPayload } from "@/lib/checkout";
import { isMissingFunctionError, parseQuoteRow, type CheckoutQuoteResult, type CheckoutQuoteRow } from "@/lib/checkoutQuote";
import { requireInput } from "@/lib/actionInput";

export type CounterOrderInput = {
  customerName: string;
  customerPhone: string;
  paymentMethod: "pix" | "cash" | "card";
  changeFor: number | null;
  observation: string;
  items: CreateOrderItemPayload[];
  idempotencyKey: string;
  couponCode: string | null;
  /** O total que a tela mostrou (cotação do banco); null enquanto o banco não tem a função de cotação. */
  expectedTotal?: number | null;
};

export type CounterOrderResult =
  | { status: "success"; publicId: string; orderNumber: number }
  /** O total mudou desde a cotação: nada foi gravado. */
  | { status: "total_changed" }
  /** A resposta de um envio anterior se perdeu: aquela venda está gravada, a de agora não. */
  | { status: "already_placed"; orderNumber: number; total: number }
  | { status: "error"; message: string };

/**
 * Venda de balcão (Frente de Caixa) — diferente de submitOrderAction
 * (guest checkout, sempre anônimo), aqui quem cria o pedido é um membro
 * AUTENTICADO do restaurante. Mesma RPC create_order (agora com
 * fulfillment_type='counter'), que exige auth.uid() + membership dentro
 * dela mesma (ver migration add_counter_orders.sql) — nunca confia só na
 * sessão aqui fora, a checagem real é sempre no servidor/banco.
 */
export async function createCounterOrderAction(input: CounterOrderInput): Promise<CounterOrderResult> {
  requireInput([input, "object"]);
  if (!isValidItemsShape(input?.items)) {
    return { status: "error", message: "Não foi possível finalizar a venda. Revise os itens e tente novamente." };
  }
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/cadastro");

  const restaurant = await getMyRestaurant(supabase);
  if (!restaurant) redirect("/onboarding/passo-1");
  await redirectIfBlocked(supabase);

  // A venda de balcão só vale com o caixa aberto: a tela já bloqueia, mas a Server Action é chamável sem a tela.
  let cashSession;
  try {
    cashSession = await getCurrentCashSession(supabase);
  } catch {
    return { status: "error", message: "Não foi possível verificar o caixa agora. Tente novamente." };
  }
  if (!cashSession) return { status: "error", message: "Abra o caixa antes de registrar vendas." };

  // create_order não é mais executável por usuários logados (só pelo servidor): a venda de balcão entra por
  // create_counter_order, que continua usando a sessão do membro e repassa para create_order(counter).
  const order = {
    p_slug: restaurant.slug,
    p_customer_name: input.customerName,
    p_customer_phone: input.customerPhone,
    p_payment_method: input.paymentMethod,
    p_items: input.items,
    p_idempotency_key: input.idempotencyKey,
    p_change_for: input.changeFor,
    p_observation: input.observation || null,
    p_coupon_code: input.couponCode,
  };

  // create_counter_checkout_order informa o total visto ao banco; sem a migration, a venda segue como antes.
  let response =
    typeof input.expectedTotal === "number" && Number.isFinite(input.expectedTotal)
      ? await supabase.rpc("create_counter_checkout_order", { p_expected_total: input.expectedTotal, p_order: order })
      : null;
  if (!response || (response.error && isMissingFunctionError(response.error.message))) {
    response = await supabase.rpc("create_counter_order", order);
  }

  const { data, error } = response;
  if (error) {
    if (error.message.includes("total_changed")) return { status: "total_changed" };
    return { status: "error", message: friendlyOrderError(error.message) };
  }

  const row = data?.[0];
  if (!row) return { status: "error", message: "Não foi possível finalizar a venda. Tente novamente." };
  if (row.differs === true) return { status: "already_placed", orderNumber: row.order_number, total: Number(row.total) };

  revalidatePath("/painel/pedidos");
  revalidatePath("/painel/caixa");
  revalidatePath("/painel");
  return { status: "success", publicId: row.public_id, orderNumber: row.order_number };
}

export type CounterProductDetailResult = { ok: true; product: PublicProductDetail; half: HalfOptions | null } | { ok: false; error: string };

/**
 * Detalhe de UM produto (preço + grupos de adicionais) para o modal de
 * "adicionar item" do PDV — reaproveita getPublicProductDetail (mesma
 * função usada pela página pública do produto), mas deriva o restaurante
 * do membro autenticado (getMyRestaurant), nunca de um restaurantId vindo
 * do cliente.
 */
export async function getCounterProductDetailAction(productId: string): Promise<CounterProductDetailResult> {
  requireInput([productId, "text"]);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/cadastro");

  const restaurant = await getMyRestaurant(supabase);
  if (!restaurant) redirect("/onboarding/passo-1");

  const getImageUrl = (path: string) => getPublicAssetUrl(supabase, path);
  const product = await getPublicProductDetail(supabase, restaurant.id, productId, getImageUrl);
  if (!product) return { ok: false, error: "Produto não encontrado." };

  return { ok: true, product, half: await loadHalfOptions(supabase, restaurant.id, product) };
}

/** O total da venda aberta no balcão, com os preços, a promoção e o cupom de agora (a mesma cotação do site). */
export async function getCounterQuoteAction(input: { items: CreateOrderItemPayload[]; couponCode: string | null }): Promise<CheckoutQuoteResult> {
  requireInput([input, "object"]);
  const invalid: CheckoutQuoteResult = { status: "error", message: "Não foi possível calcular o total. Revise os itens." };
  if (!isValidItemsShape(input?.items)) return invalid;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/cadastro");

  const restaurant = await getMyRestaurant(supabase);
  if (!restaurant) return invalid;

  const { data, error } = await callPublicRpc<CheckoutQuoteRow[]>("quote_checkout", {
    p_slug: restaurant.slug,
    p_fulfillment_type: "dine_in",
    p_items: input.items,
    p_coupon_code: input.couponCode,
  });
  if (error) {
    // Sem a função (banco antigo) ou sem o caminho do servidor, o balcão segue com a conta local, como antes: a
    // venda dele não depende da chave de servidor.
    if (isMissingFunctionError(error.message) || error.message === CHECKOUT_UNAVAILABLE) return { status: "unavailable" };
    return { status: "error", message: friendlyOrderError(error.message) };
  }
  const row = data?.[0];
  return row ? { status: "ok", quote: parseQuoteRow(row, null) } : invalid;
}

/** Prévia da promoção automática no PDV: a loja vem do membro logado (nunca do cliente). Falha vira "sem promoção". */
export async function previewCounterPromotionAction(subtotal: number): Promise<PromotionPreview> {
  requireInput([subtotal, "number"]);
  if (!Number.isFinite(subtotal) || subtotal < 0) return null;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/cadastro");

  const restaurant = await getMyRestaurant(supabase);
  if (!restaurant) return null;

  // A loja vem do membro logado (getMyRestaurant); a leitura em si roda pelo servidor.
  const { data, error } = await callPublicRpc<{ name: string; discount_amount: string | number }[]>("preview_promotion", {
    p_slug: restaurant.slug,
    p_subtotal: subtotal,
  });
  if (error) return null;
  const row = data?.[0];
  return row ? { name: String(row.name), discountAmount: Number(row.discount_amount) } : null;
}

export type ValidateCounterCouponResult =
  | { status: "success"; code: string; discountAmount: number }
  | { status: "error"; message: string };

function friendlyCouponValidationError(message: string): string {
  const normalized = message.toLowerCase();
  if (normalized.includes("coupon_not_found")) return "Cupom não encontrado.";
  if (normalized.includes("coupon_inactive")) return "Este cupom não está mais ativo.";
  if (normalized.includes("coupon_expired")) return "Este cupom expirou.";
  if (normalized.includes("coupon_usage_limit_reached")) return "Este cupom atingiu o limite de usos.";
  if (normalized.includes("coupon_below_minimum_order")) return "O valor da venda ainda não atinge o mínimo exigido por este cupom.";
  return "Não foi possível validar o cupom agora. Tente novamente.";
}

/** Mesma RPC validate_coupon do checkout público, mas derivando o
 * restaurante do caixa autenticado (getMyRestaurant) em vez de receber um
 * slug do cliente — o PDV não precisa saber o slug da própria loja. */
export async function validateCounterCouponAction(code: string, subtotal: number): Promise<ValidateCounterCouponResult> {
  requireInput([code, "text"], [subtotal, "number"]);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/cadastro");

  const restaurant = await getMyRestaurant(supabase);
  if (!restaurant) redirect("/onboarding/passo-1");

  const { data, error } = await callPublicRpc<{ code: string; discount_amount: string | number }[]>("validate_coupon", {
    p_slug: restaurant.slug,
    p_code: code,
    p_subtotal: subtotal,
  });
  if (error) return { status: "error", message: friendlyCouponValidationError(error.message) };

  const row = data?.[0];
  if (!row) return { status: "error", message: "Cupom não encontrado." };

  return { status: "success", code: row.code, discountAmount: Number(row.discount_amount) };
}
