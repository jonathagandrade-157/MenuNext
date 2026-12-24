import { redirect } from "next/navigation";
import { TablesClient, type PanelTable } from "@/components/painel/mesas/TablesClient";
import type { BillOrder } from "@/lib/tables";
import { getAuthedUser, getMyMembership, getMyRestaurant } from "@/lib/tenant";

/** Mesas (JON-205): contas abertas para fechar no caixa e, para o dono, cadastro e QR de cada mesa. */
export default async function MesasPage() {
  const { supabase, user } = await getAuthedUser();
  if (!user) redirect("/cadastro");
  const restaurant = await getMyRestaurant(supabase);
  if (!restaurant) redirect("/onboarding/passo-1");
  const membership = await getMyMembership(supabase, restaurant.id);

  const [tables, bills] = await Promise.all([
    supabase.from("restaurant_tables").select("id, label, code, is_active").eq("restaurant_id", restaurant.id).order("created_at"),
    supabase
      .from("table_bills")
      .select("id, table_id, opened_at, orders(id, order_number, status, total)")
      .eq("restaurant_id", restaurant.id)
      .is("closed_at", null),
  ]);

  // Sem a migration de mesas no banco, a tela avisa em vez de quebrar.
  if (tables.error || bills.error) {
    return (
      <div className="p-4">
        <h1 className="text-headline-md text-graphite">Mesas</h1>
        <p className="mt-2 text-body-md text-text-muted">O pedido na mesa ainda não está disponível nesta loja.</p>
      </div>
    );
  }

  const openBills = new Map((bills.data ?? []).map((b) => [b.table_id as string, b]));
  const rows: PanelTable[] = (tables.data ?? []).map((t) => {
    const bill = openBills.get(t.id as string);
    return {
      id: t.id as string,
      label: t.label as string,
      code: t.code as string,
      isActive: Boolean(t.is_active),
      bill: bill
        ? { id: bill.id as string, orders: ([...(bill.orders ?? [])] as BillOrder[]).sort((a, b) => a.order_number - b.order_number) }
        : null,
    };
  });

  return <TablesClient slug={restaurant.slug} storeName={restaurant.name} isOwner={membership?.role === "OWNER"} tables={rows} />;
}
