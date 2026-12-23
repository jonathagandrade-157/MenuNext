import { redirect } from "next/navigation";
import { getAuthedUser, getMyMembership, getMyRestaurant } from "@/lib/tenant";
import { getPublicCategoriesWithProducts } from "@/lib/store";
import { getPublicAssetUrl } from "@/lib/storage/assets";
import { summarizeIfoodSales } from "@/lib/cash";
import { formatCurrencyBRL } from "@/lib/orders";
import { getCashHistory, getCashMovements, getCashMovementsForSession, getCashSessionSales, getCashSessionTotals, getCurrentCashSession } from "@/lib/cash";
import { CaixaClient } from "@/components/painel/caixa/CaixaClient";
import { CashSessionBar } from "@/components/painel/caixa/CashSessionBar";
import { CashHistory } from "@/components/painel/caixa/CashHistory";
import { CashSessionDetail } from "@/components/painel/caixa/CashSessionDetail";
import { CashMovements } from "@/components/painel/caixa/CashMovements";

// Frente de Caixa / PDV real (decisão tomada com o usuário): pedidos de
// balcão usam fulfillment_type='counter' (novo), reaproveitando
// create_order/advance_order_status/cancel_order e todo o fluxo de
// KDS/Kanban já existentes — ver migration add_counter_orders.sql.
// Acessível a STAFF (operacional, mesmo grupo de Pedidos/KDS/Cardápio no
// layout do painel — não é ownerOnly). Abrir/fechar o caixa também é do STAFF;
// o histórico de diferenças de caixa é só do OWNER (cash_history devolve vazio aos demais).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function CaixaPage(props: PageProps<"/painel/caixa">) {
  const params = await props.searchParams;
  const { supabase, user } = await getAuthedUser();
  if (!user) redirect("/cadastro");

  const restaurant = await getMyRestaurant(supabase);
  if (!restaurant) redirect("/onboarding/passo-1");

  const getImageUrl = (path: string) => getPublicAssetUrl(supabase, path);
  const [categories, cashSession, membership] = await Promise.all([
    getPublicCategoriesWithProducts(supabase, restaurant.id, getImageUrl),
    getCurrentCashSession(supabase),
    getMyMembership(supabase, restaurant.id),
  ]);
  const history = membership?.role === "OWNER" ? await getCashHistory(supabase, 15) : [];
  // Detalhe de uma sessão do histórico: só OWNER (as RPCs devolvem vazio aos demais) e só se o id está no histórico.
  const wanted = typeof params.sessao === "string" && UUID.test(params.sessao) ? params.sessao : null;
  const detailRow = membership?.role === "OWNER" && wanted ? history.find((h) => h.id === wanted) ?? null : null;
  const detail = detailRow
    ? { sales: await getCashSessionSales(supabase, detailRow.id), movements: await getCashMovementsForSession(supabase, detailRow.id), totals: await getCashSessionTotals(supabase, detailRow.id) }
    : null;
  const movements = cashSession ? await getCashMovements(supabase) : { available: false, rows: [] };

  // Sem a migração do iFood a coluna não existe: o erro é ignorado e o resumo não aparece.
  const ifoodRows = cashSession
    ? (await supabase.from("orders").select("total, payment_method").eq("restaurant_id", restaurant.id)
        .eq("channel", "ifood").neq("status", "cancelled").gte("created_at", cashSession.openedAt)).data
    : null;
  const ifood = summarizeIfoodSales(ifoodRows ?? []);

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-8">
      <div>
        <h1 className="text-headline-lg text-graphite">Frente de Caixa</h1>
        <p className="mt-0.5 text-body-md text-text-muted">
          Registre vendas de balcão e telefone. O pedido entra direto no Kanban/KDS, igual aos pedidos online.
        </p>
      </div>

      <CashSessionBar session={cashSession} />

      {ifood.orders > 0 && (
        <p role="status" className="rounded-xl border border-border bg-surface-card px-4 py-3 text-body-md text-graphite">
          <b>iFood desde a abertura:</b> {ifood.orders} pedido(s), {formatCurrencyBRL(ifood.total)} ({formatCurrencyBRL(ifood.paidInApp)} pagos no app).
          Não entram no valor esperado da gaveta.
        </p>
      )}
      {cashSession && movements.available && <CashMovements rows={movements.rows} />}

      <CaixaClient
        categories={categories}
        paymentPix={restaurant.payment_pix}
        paymentCash={restaurant.payment_cash}
        paymentCard={restaurant.payment_card}
        cashOpen={cashSession !== null}
      />

      {detailRow && detail?.sales.available && (
        <CashSessionDetail session={detailRow} sales={detail.sales.sales} movements={detail.movements.rows} totals={detail.totals} />
      )}

      <CashHistory rows={history} />
    </div>
  );
}
