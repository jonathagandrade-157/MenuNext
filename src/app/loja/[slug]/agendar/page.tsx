import Link from "next/link";
import { ScheduleCheckoutClient } from "@/components/loja/ScheduleCheckoutClient";
import { StoreNotFound } from "@/components/loja/StoreNotFound";
import type { PaymentMethod } from "@/lib/checkout";
import { getScheduleSlots } from "@/lib/schedulePublic";
import { groupSlots } from "@/lib/scheduling";
import { getCachedPublicRestaurant } from "@/lib/storeRestaurant";

export default async function Page({ params }: PageProps<"/loja/[slug]/agendar">) {
  const { slug } = await params;
  const restaurant = await getCachedPublicRestaurant(slug);
  if (!restaurant) return <StoreNotFound />;

  const days = groupSlots(await getScheduleSlots(slug));
  const methods: PaymentMethod[] = [
    ...(restaurant.payment_pix ? (["pix"] as const) : []),
    ...(restaurant.payment_cash ? (["cash"] as const) : []),
    ...(restaurant.payment_card ? (["card"] as const) : []),
  ];

  if (days.length === 0 || methods.length === 0) {
    return (
      <div className="flex min-h-[70vh] flex-col items-center justify-center gap-3 px-6 text-center">
        <h1 className="text-lg font-extrabold text-graphite">Sem horários para agendar agora</h1>
        <p className="max-w-xs text-sm text-text-muted">Não há vaga de retirada disponível nesta loja no momento.</p>
        <Link href={`/loja/${slug}`} className="text-sm font-semibold text-primary hover:underline">
          ← Voltar para o cardápio
        </Link>
      </div>
    );
  }

  return <ScheduleCheckoutClient slug={slug} days={days} methods={methods} storeWhatsapp={restaurant.contact_whatsapp} />;
}
