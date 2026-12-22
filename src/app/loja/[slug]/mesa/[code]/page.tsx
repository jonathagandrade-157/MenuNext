import type { Metadata } from "next";
import Link from "next/link";
import { TableArrival } from "@/components/loja/TableArrival";
import { getPublicTable } from "@/lib/tablePublic";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function Page({ params }: PageProps<"/loja/[slug]/mesa/[code]">) {
  const { slug, code } = await params;
  const table = await getPublicTable(slug, code);

  if (!table) {
    return (
      <div className="flex min-h-[70vh] flex-col items-center justify-center gap-3 px-6 text-center">
        <h1 className="text-lg font-extrabold text-graphite">QR Code de mesa não reconhecido</h1>
        <p className="max-w-xs text-sm text-text-muted">Esta mesa pode ter sido desativada ou o QR foi trocado. Chame o atendente.</p>
        <Link href={`/loja/${slug}`} className="text-sm font-semibold text-primary hover:underline">
          Ver o cardápio
        </Link>
      </div>
    );
  }

  return <TableArrival slug={slug} code={code} label={table.label} />;
}
