"use client";

import Link from "next/link";
import { useState } from "react";
import { optOutCartReminderAction } from "@/lib/actions/cartReminder";

/** A recusa exige um toque: pré-visualização de link não pode decidir pelo cliente. */
export function CartReminderOptOut({ slug, token }: { slug: string; token: string }) {
  const [state, setState] = useState<"ask" | "busy" | "done" | "error">("ask");

  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="text-headline-sm text-graphite">{state === "done" ? "Pronto" : "Lembretes desta loja"}</h1>
      <p role="status" className="max-w-xs text-body-md text-text-muted">
        {state === "done"
          ? "Esta loja não vai mais mandar lembretes para o seu número."
          : state === "error"
            ? "Não foi possível registrar agora. O link pode ter vencido; tente de novo mais tarde."
            : "Quer parar de receber lembretes de pedidos não concluídos?"}
      </p>
      {state !== "done" && (
        <button
          type="button"
          disabled={state === "busy"}
          onClick={async () => {
            setState("busy");
            setState((await optOutCartReminderAction(token)).ok ? "done" : "error");
          }}
          className="h-12 w-full max-w-xs rounded-xl bg-primary text-sm font-bold text-white disabled:opacity-50"
        >
          Não quero mais lembretes
        </button>
      )}
      <Link href={`/loja/${slug}`} className="text-sm font-semibold text-primary hover:underline">
        Ver o cardápio
      </Link>
    </div>
  );
}
