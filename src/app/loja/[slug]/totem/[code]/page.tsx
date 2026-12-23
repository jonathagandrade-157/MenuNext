import type { Metadata } from "next";
import Link from "next/link";
import { KioskActivation } from "@/components/loja/KioskActivation";
import { getPublicKiosk } from "@/lib/tablePublic";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function Page({ params }: PageProps<"/loja/[slug]/totem/[code]">) {
  const { slug, code } = await params;
  const kiosk = await getPublicKiosk(slug, code);

  if (!kiosk) {
    return (
      <div className="flex min-h-[70vh] flex-col items-center justify-center gap-3 px-6 text-center">
        <h1 className="text-lg font-extrabold text-graphite">Totem não reconhecido</h1>
        <p className="max-w-xs text-sm text-text-muted">O dono da loja precisa marcar este ponto como totem em Mesas.</p>
        <Link href={`/loja/${slug}`} className="text-sm font-semibold text-primary hover:underline">
          Ver o cardápio
        </Link>
      </div>
    );
  }

  return <KioskActivation slug={slug} code={code} label={kiosk.label} />;
}
