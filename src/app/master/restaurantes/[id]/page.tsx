import { notFound } from "next/navigation";
import { requireMasterPage } from "@/lib/tenant";
import { getMasterRestaurant } from "@/lib/masterRestaurants";
import { RestaurantDetailView } from "@/components/master/RestaurantDetailView";
import { getMasterRestaurantTrialEnd, summarizeTrial } from "@/lib/trialExtension";
import { getMasterAudit } from "@/lib/audit";
import { getMasterRestaurantFeatures } from "@/lib/restaurantFeatures";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function Page(props: PageProps<"/master/restaurantes/[id]">) {
  const { supabase } = await requireMasterPage();

  // Um id que não é UUID faria o Postgres lançar erro de cast (500); aqui
  // vira 404 como qualquer restaurante inexistente.
  const { id } = await props.params;
  if (!UUID_PATTERN.test(id)) notFound();

  const detail = await getMasterRestaurant(supabase, id);
  if (!detail) notFound();

  const [trialEnd, audit, features] = await Promise.all([
    getMasterRestaurantTrialEnd(supabase, id),
    getMasterAudit(supabase, { limit: 10, restaurantId: id }),
    getMasterRestaurantFeatures(supabase, id),
  ]);
  const trial = summarizeTrial(trialEnd, new Date());

  return <RestaurantDetailView detail={detail} trial={trial} audit={audit.rows} features={features} />;
}
