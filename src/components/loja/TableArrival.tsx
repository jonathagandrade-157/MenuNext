"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { saveTableContext } from "./tableContext";

/** Chegada pelo QR: lembra a mesa neste celular e abre o cardápio. */
export function TableArrival({ slug, code, label }: { slug: string; code: string; label: string }) {
  const router = useRouter();
  useEffect(() => {
    saveTableContext(slug, code, label);
    router.replace(`/loja/${slug}`);
  }, [slug, code, label, router]);

  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center gap-3 px-6 text-center">
      <p className="text-headline-sm text-graphite">Mesa {label}</p>
      <Link href={`/loja/${slug}`} className="text-sm font-semibold text-primary hover:underline">
        Abrir o cardápio
      </Link>
    </div>
  );
}
