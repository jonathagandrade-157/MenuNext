"use client";

import { useState, useTransition } from "react";
import { Star } from "lucide-react";
import { submitReviewAction } from "@/lib/actions/review";
import { REVIEW_COMMENT_MAX } from "@/lib/reviews";

export function ReviewForm({ slug, publicId, state }: { slug: string; publicId: string; state: "open" | "done" }) {
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [done, setDone] = useState(state === "done");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <section className="space-y-3 rounded-2xl border border-border bg-surface-card p-4 text-left shadow-card">
      {done ? (
        <p role="status" className="text-body-md font-semibold text-graphite">
          Obrigado pela avaliação!
        </p>
      ) : (
        <>
          <h2 className="text-body-lg font-bold text-graphite">Como foi o seu pedido?</h2>
          <div className="flex gap-1" role="radiogroup" aria-label="Nota">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={rating === n}
                aria-label={`${n} ${n === 1 ? "estrela" : "estrelas"}`}
                onClick={() => setRating(n)}
                className="flex h-11 w-11 items-center justify-center rounded-xl"
              >
                <Star className={`h-7 w-7 ${n <= rating ? "fill-amber text-amber" : "text-slate-300"}`} aria-hidden />
              </button>
            ))}
          </div>
          <textarea
            aria-label="Comentário (opcional)"
            value={comment}
            maxLength={REVIEW_COMMENT_MAX}
            rows={3}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Quer contar algo para a loja? (opcional)"
            className="w-full rounded-xl border border-border bg-surface-card px-3 py-2.5 text-body-md text-graphite placeholder:text-slate-400 focus:border-primary focus:outline-none"
          />
          <p className="text-label-sm font-normal text-text-muted">Só a loja vê. Não inclua dados pessoais.</p>
          {error && <p className="text-body-sm font-semibold text-red">{error}</p>}
          <button
            type="button"
            disabled={rating === 0 || pending}
            onClick={() =>
              startTransition(async () => {
                setError(null);
                const result = await submitReviewAction(slug, publicId, rating, comment);
                if (result.ok) setDone(true);
                else setError(result.error);
              })
            }
            className="flex h-11 w-full items-center justify-center rounded-xl bg-primary px-4 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {pending ? "Enviando..." : "Enviar avaliação"}
          </button>
        </>
      )}
    </section>
  );
}
