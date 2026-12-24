import type { Metadata } from "next";
import { CourierClient } from "@/components/entregas/CourierClient";
import { getCourierRun } from "@/lib/courierPublic";

// O endereço é a credencial: fora de buscadores e sem vazar em referrer para os apps de mapa/telefone.
export const metadata: Metadata = { title: "Minhas entregas", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function Page({ params }: PageProps<"/entregas/[token]">) {
  const { token } = await params;
  const run = await getCourierRun(token);

  return (
    <main className="mx-auto min-h-screen max-w-md px-3.5 py-5">
      {run ? (
        <>
          <h1 className="text-headline-md text-graphite">Entregas de {run.courierName}</h1>
          <p className="mb-4 text-body-md text-text-muted">{run.restaurantName}</p>
          <CourierClient token={token} deliveries={run.deliveries} />
        </>
      ) : (
        <div className="flex min-h-[70vh] flex-col items-center justify-center gap-2 text-center">
          <h1 className="text-headline-md text-graphite">Nenhuma entrega neste link</h1>
          <p className="max-w-xs text-body-md text-text-muted">Ele vale só enquanto há entrega em aberto. Peça um novo link à loja.</p>
        </div>
      )}
    </main>
  );
}
