import { Card } from "@/components/ui/Card";
import { averageRating, type Review } from "@/lib/reviews";
import { requireOwnerPage } from "@/lib/tenant";

// Restrita ao OWNER: a RLS de order_reviews também só entrega ao dono.
export default async function Page() {
  const { supabase, restaurant } = await requireOwnerPage();
  const { data, error } = await supabase
    .from("order_reviews")
    .select("rating, comment, created_at, orders(order_number)")
    .eq("restaurant_id", restaurant.id)
    .order("created_at", { ascending: false })
    .limit(500);

  const reviews: Review[] = (data ?? []).map((row) => ({
    rating: row.rating,
    comment: row.comment,
    createdAt: row.created_at,
    orderNumber: (row.orders as unknown as { order_number: number } | null)?.order_number ?? 0,
  }));
  const average = averageRating(reviews);

  return (
    <div className="mx-auto max-w-3xl space-y-4 px-4 py-6 sm:px-6 sm:py-8">
      <div>
        <h1 className="text-headline-lg text-graphite">Avaliações</h1>
        <p className="mt-0.5 text-body-md text-text-muted">O que os clientes disseram depois do pedido. Só você vê.</p>
      </div>

      {error ? (
        <Card className="p-5 text-body-md text-text-muted">As avaliações não estão disponíveis agora.</Card>
      ) : average === null ? (
        <Card className="p-5 text-body-md text-text-muted">Nenhuma avaliação ainda. O convite aparece na página do pedido concluído.</Card>
      ) : (
        <>
          <Card className="p-5">
            <p className="text-headline-lg text-graphite">{average.toLocaleString("pt-BR", { minimumFractionDigits: 1 })} de 5</p>
            <p className="text-body-sm text-text-muted">
              {reviews.length} {reviews.length === 1 ? "avaliação" : "avaliações"}
              {reviews.length === 500 ? " mais recentes" : ""}
            </p>
          </Card>
          <ul className="space-y-2">
            {reviews.map((review) => (
              <li key={`${review.orderNumber}-${review.createdAt}`}>
                <Card className="space-y-1 p-4">
                  <p className="text-body-md font-bold text-graphite">
                    <span aria-label={`Nota ${review.rating} de 5`}>
                      {"★".repeat(review.rating)}
                      <span className="text-slate-300">{"★".repeat(5 - review.rating)}</span>
                    </span>{" "}
                    <span className="text-label-md text-text-muted">
                      Pedido #{review.orderNumber} · {new Date(review.createdAt).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}
                    </span>
                  </p>
                  {review.comment && <p className="whitespace-pre-wrap break-words text-body-md text-graphite">{review.comment}</p>}
                </Card>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
