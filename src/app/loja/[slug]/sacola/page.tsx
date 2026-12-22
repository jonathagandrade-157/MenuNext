import { createClient } from "@/lib/supabase/server";
import { computeStoreOpenState, getPublicBusinessHours } from "@/lib/store";
import { getCachedPublicRestaurant } from "@/lib/storeRestaurant";
import { SacolaClient } from "@/components/loja/SacolaClient";
import { StoreNotFound } from "@/components/loja/StoreNotFound";
import { getScheduleSlots } from "@/lib/schedulePublic";

export default async function Page({ params }: PageProps<"/loja/[slug]/sacola">) {
  const { slug } = await params;
  const supabase = await createClient();

  const restaurant = await getCachedPublicRestaurant(slug);
  if (!restaurant) return <StoreNotFound />;

  const businessHours = await getPublicBusinessHours(supabase, restaurant.id);
  const openState = computeStoreOpenState(restaurant.status, businessHours);
  const scheduleAvailable = openState.status !== "paused" && openState.status !== "closed_permanently" && (await getScheduleSlots(slug)).length > 0;
  const canCheckout = openState.status === "open";
  const unavailableReason =
    openState.status === "paused"
      ? "Esta loja está pausada temporariamente e não está aceitando novos pedidos agora."
      : openState.status === "closed_permanently"
        ? "Esta loja está encerrada e não está aceitando novos pedidos."
        : openState.status === "closed_hours"
          ? scheduleAvailable
            ? "Esta loja está fechada agora. Você pode agendar a retirada."
            : "Esta loja está fechada no momento. Volte durante o horário de funcionamento para finalizar o pedido."
          : null;

  return <SacolaClient slug={slug} canCheckout={canCheckout} unavailableReason={unavailableReason} scheduleAvailable={scheduleAvailable} />;
}
