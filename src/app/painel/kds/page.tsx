import { redirect } from "next/navigation";
import { getAuthedUser, getMyRestaurant } from "@/lib/tenant";
import { getActiveOrdersForKanban, getDashboardOrderMetrics, KDS_COLUMNS } from "@/lib/orders";
import { getConfiguredStations } from "@/lib/kdsData";
import { KanbanBoard } from "@/components/painel/pedidos/KanbanBoard";
import { DelayShortcut } from "@/components/painel/pedidos/DelayShortcut";
import { SoldOutShortcut } from "@/components/painel/pedidos/SoldOutShortcut";

/**
 * KDS — Cozinha (JON-23). Visão focada em preparo, derivada do mesmo
 * KanbanBoard de /painel/pedidos (mesma fonte de dados, mesma RPC de
 * avanço de status, mesmo Realtime) — só restringe as colunas visíveis
 * (KDS_COLUMNS) e liga o cronômetro de tempo decorrido por pedido, usando
 * a meta de tempo de preparo (metrics.averagePrepMinutes) já calculada
 * para o Dashboard. Nenhuma tabela/coluna nova.
 */
export default async function KdsPage() {
  const { supabase, user } = await getAuthedUser();
  if (!user) redirect("/cadastro");

  const restaurant = await getMyRestaurant(supabase);
  if (!restaurant) redirect("/onboarding/passo-1");

  const [stations, initialOrders, metrics] = await Promise.all([
    getConfiguredStations(supabase, restaurant.id),
    getActiveOrdersForKanban(supabase, restaurant.id),
    getDashboardOrderMetrics(supabase, restaurant.id),
  ]);

  // Média que arredonda para 0 (pedidos avançados em segundos) não é meta: marcaria todo pedido como atrasado.
  const average = metrics.averagePrepMinutes;
  const targetPrepMinutes = average !== null && Math.round(average) >= 1 ? average : null;

  return (
    <div className="flex h-[calc(100vh-4rem)] flex-col">
      <div className="px-4 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-headline-md text-graphite">Cozinha (KDS)</h1>
          <div className="flex flex-wrap gap-2">
            <DelayShortcut />
            <SoldOutShortcut />
          </div>
        </div>
        <p className="text-body-md text-text-muted">
          Fila de preparo em tempo real — novos pedidos, em preparo e prontos para despacho.
          {targetPrepMinutes !== null && <> Meta de preparo hoje: {Math.round(targetPrepMinutes)} min.</>}
        </p>
      </div>
      <KanbanBoard
        stations={stations}
        showScheduled={false}
        restaurantId={restaurant.id}
        initialOrders={initialOrders}
        columns={KDS_COLUMNS}
        channelPrefix="kds"
        showElapsedTime
        targetPrepMinutes={targetPrepMinutes}
      />
    </div>
  );
}
