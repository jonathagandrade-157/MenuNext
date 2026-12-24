"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { RotateCcw } from "lucide-react";
import { useBag } from "@/contexts/BagContext";
import { repeatOrderAction } from "@/lib/actions/repeatOrder";
import type { BagItem } from "@/lib/bag";

type Result = { items: BagItem[]; notes: string[] };

/** Recria a sacola desta loja a partir do pedido aberto, com preço e disponibilidade de agora. */
export function RepeatOrderButton({ slug, publicId }: { slug: string; publicId: string }) {
  const router = useRouter();
  const { items: currentItems, replaceBag } = useBag();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Result | null>(null);
  const [done, setDone] = useState<Result | null>(null);

  function apply(result: Result) {
    setPending(null);
    if (result.items.length > 0) replaceBag(result.items);
    // Sem nada a avisar, vai direto para a sacola; senão o cliente lê antes.
    if (result.items.length > 0 && result.notes.length === 0) router.push(`/loja/${slug}/sacola`);
    else setDone(result);
  }

  async function repeat() {
    setError(null);
    setDone(null);
    setBusy(true);
    const result = await repeatOrderAction(slug, publicId).catch(() => null);
    setBusy(false);
    if (!result || !result.ok) {
      setError(result ? result.error : "Sem conexão. Tente novamente.");
      return;
    }
    if (currentItems.length > 0 && result.items.length > 0) setPending(result);
    else apply(result);
  }

  const secondary = "flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-border text-sm font-bold text-graphite disabled:opacity-50";

  return (
    <div className="space-y-2">
      <button type="button" disabled={busy} onClick={() => void repeat()} className={secondary}>
        <RotateCcw className="h-4 w-4" aria-hidden />
        {busy ? "Montando a sacola..." : "Repetir pedido"}
      </button>
      {error && <p role="alert" className="text-center text-xs font-semibold text-red">{error}</p>}
      {pending && (
        <div role="alertdialog" aria-label="Substituir a sacola" className="space-y-2 rounded-xl border border-amber/30 bg-amber/10 p-3">
          <p className="text-body-sm text-graphite">Sua sacola já tem itens. Substituir pelos deste pedido?</p>
          <button type="button" onClick={() => apply(pending)} className="h-10 w-full rounded-lg bg-primary text-label-lg text-white">
            Substituir a sacola
          </button>
          <button type="button" onClick={() => setPending(null)} className={secondary}>
            Manter a sacola atual
          </button>
        </div>
      )}
      {done && (
        <div role="status" className="space-y-2 rounded-xl border border-border bg-surface-subdued p-3">
          <ul className="space-y-1 text-body-sm text-graphite">
            {done.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
          {done.items.length > 0 ? (
            <Link href={`/loja/${slug}/sacola`} className="flex h-10 w-full items-center justify-center rounded-lg bg-primary text-label-lg text-white">
              Ver a sacola
            </Link>
          ) : (
            <p className="text-body-sm text-text-muted">Nenhum item pôde ser repetido. Sua sacola não mudou.</p>
          )}
        </div>
      )}
    </div>
  );
}
