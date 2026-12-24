"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useBag } from "@/contexts/BagContext";
import { removeAddonsFromBagItem, type BagItemProblem } from "@/lib/bag";

/** Diz o que acabou e resolve uma linha por vez, sem mexer no resto da sacola. */
export function BagAvailabilityNotice({
  slug,
  problems,
  onResolve,
}: {
  slug: string;
  problems: BagItemProblem[];
  /** Chamado quando o cliente resolve uma linha (o checkout limpa o erro antigo). */
  onResolve?: () => void;
}) {
  const router = useRouter();
  const { items, removeItem, replaceItem } = useBag();
  const notice = useRef<HTMLDivElement>(null);
  const hasProblems = problems.length > 0;
  // Quem tentou finalizar está no fim da tela: leva até o aviso.
  useEffect(() => {
    if (hasProblems) notice.current?.scrollIntoView({ block: "center" });
  }, [hasProblems]);
  if (!hasProblems) return null;

  const button = "mt-1.5 min-h-11 rounded-lg border border-red/30 bg-surface-card px-3 py-1.5 text-label-md text-red hover:bg-red/10";

  return (
    <div ref={notice} role="alert" className="space-y-2 rounded-xl border border-red/30 bg-red/5 px-3.5 py-3">
      {problems.map((problem) => {
        const item = items.find((i) => i.key === problem.key);
        if (!item) return null;
        const names = problem.goneAddons.map((a) => a.name).join(", ");
        return (
          <div key={problem.key} className="text-body-sm text-graphite">
            {problem.productGone ? (
              <>
                <p>
                  <strong>{problem.name}</strong> acabou.
                </p>
                <button type="button" className={button} onClick={() => { removeItem(problem.key); onResolve?.(); }}>
                  Tirar {problem.name}
                </button>
              </>
            ) : problem.needsNewChoice ? (
              <>
                <p>
                  <strong>{names}</strong> acabou em {problem.name}. Escolha outra opção.
                </p>
                <button
                  type="button"
                  className={button}
                  onClick={() => {
                    removeItem(problem.key);
                    router.push(`/loja/${slug}/produto/${item.productId}`);
                  }}
                >
                  Escolher de novo
                </button>
              </>
            ) : (
              <>
                <p>
                  <strong>{names}</strong> acabou em {problem.name}.
                </p>
                <button
                  type="button"
                  className={button}
                  onClick={() => {
                    replaceItem(problem.key, removeAddonsFromBagItem(item, problem.goneAddons.map((a) => a.addonId)));
                    onResolve?.();
                  }}
                >
                  Tirar {names} e manter o item
                </button>
              </>
            )}
          </div>
        );
      })}
      <p className="text-label-sm font-normal text-text-muted">Confira o novo total antes de continuar.</p>
    </div>
  );
}
