import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { computeStoreOpenState, getPublicBusinessHours } from "@/lib/store";
import { getCachedPublicRestaurant } from "@/lib/storeRestaurant";
import { CheckoutClient } from "@/components/loja/CheckoutClient";
import { CheckoutSwitch } from "@/components/loja/CheckoutSwitch";
import { StoreNotFound } from "@/components/loja/StoreNotFound";
import { getPublicDeliveryDelay } from "@/lib/deliveryDelayPublic";
import { getPublicLoyalty } from "@/lib/loyaltyPublic";
import { getStoreOffers } from "@/lib/storeFeatures";
import { fulfillmentOptions } from "@/lib/checkout";
import { getPublicPickupAddress } from "@/lib/pickupAddressPublic";

export default async function Page({ params, searchParams }: PageProps<"/loja/[slug]/checkout">) {
  const { slug } = await params;
  const { modo } = await searchParams;
  const supabase = await createClient();

  const restaurant = await getCachedPublicRestaurant(slug);
  if (!restaurant) return <StoreNotFound />;

  const businessHours = await getPublicBusinessHours(supabase, restaurant.id);
  const openState = computeStoreOpenState(restaurant.status, businessHours);

  // O checkout só é liberado com a loja realmente "open" — mesma regra que
  // já bloqueia adicionar produto à sacola (ProdutoPublicoPage). Nunca
  // renderiza o formulário se a RPC create_order já vai recusar de
  // qualquer forma.
  // JON-231: basta a loja ter entrega OU retirada; a tela oferece o que estiver ligado.
  const reason =
    openState.status === "paused"
      ? "Esta loja está pausada temporariamente e não está aceitando pedidos agora."
      : openState.status === "closed_permanently"
        ? "Esta loja está encerrada e não está aceitando pedidos."
        : openState.status !== "open"
          ? "Esta loja está fechada no momento. Volte durante o horário de funcionamento para finalizar o pedido."
          : fulfillmentOptions(restaurant.service_delivery, restaurant.service_pickup).length === 0
            ? "Esta loja não está recebendo pedidos pela internet no momento. Fale com a loja para fazer o seu pedido."
            : null;

  // Na mesa não há entrega nem endereço: só exige a loja aberta.
  const storeOpen = openState.status === "open";
  if (reason) {
    return (
      <CheckoutSwitch slug={slug} storeOpen={storeOpen} storeWhatsapp={restaurant.contact_whatsapp}>
      <div className="flex min-h-[70vh] flex-col items-center justify-center gap-3 px-6 text-center">
        <h1 className="text-lg font-extrabold text-graphite">Não é possível finalizar o pedido agora</h1>
        <p className="max-w-xs text-sm text-text-muted">{reason}</p>
        <Link href={`/loja/${slug}/sacola`} className="text-sm font-semibold text-primary hover:underline">
          ← Voltar para a sacola
        </Link>
      </div>
      </CheckoutSwitch>
    );
  }

  const [delay, loyaltyRule, pickupAddress, offers] = await Promise.all([
    getPublicDeliveryDelay(slug),
    getPublicLoyalty(slug),
    restaurant.service_pickup ? getPublicPickupAddress(slug) : Promise.resolve(null),
    getStoreOffers(slug),
  ]);

  return (
    <CheckoutSwitch slug={slug} storeOpen={storeOpen} storeWhatsapp={restaurant.contact_whatsapp}>
    <CheckoutClient
      slug={slug}
      estimatedMin={restaurant.estimated_delivery_min_minutes}
      estimatedMax={restaurant.estimated_delivery_max_minutes}
      initialDelay={delay}
      deliveryFeeMethod={restaurant.delivery_fee_method}
      deliveryRadiusKm={restaurant.delivery_radius_km}
      minimumOrderValue={restaurant.minimum_order_value}
      paymentPix={restaurant.payment_pix}
      paymentCash={restaurant.payment_cash}
      paymentCard={restaurant.payment_card}
      loyaltyRule={loyaltyRule}
      whatsappNotices={offers.whatsappNotices}
      cartReminders={offers.cartReminders}
      serviceDelivery={restaurant.service_delivery}
      servicePickup={restaurant.service_pickup}
      initialFulfillment={modo === "retirada" ? "pickup" : undefined}
      pickupAddress={pickupAddress}
      storeWhatsapp={restaurant.contact_whatsapp}
    />
    </CheckoutSwitch>
  );
}
