"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { resetKiosk } from "./kioskSession";
import { clearTableContext, saveTableContext, useTableContext } from "./tableContext";

const BIG = "h-14 w-full max-w-sm rounded-xl text-base font-bold disabled:opacity-50";

/** Ligar/desligar o modo totem neste aparelho. Ligar encerra qualquer sessão do painel aqui. */
export function KioskActivation({ slug, code, label }: { slug: string; code: string; label: string }) {
  const context = useTableContext(slug);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (context === undefined) return null;
  const active = context?.kiosk === true && context.code === code;

  async function activate() {
    setBusy(true);
    setError(null);
    const { error: signOutError } = await createClient().auth.signOut({ scope: "local" });
    if (signOutError) {
      setError("Não foi possível sair do painel neste aparelho. Verifique a internet e tente de novo.");
      setBusy(false);
      return;
    }
    saveTableContext(slug, code, label, true);
    resetKiosk(slug);
  }

  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="text-headline-md text-graphite">{active ? "Modo totem ligado" : "Ligar o modo totem neste aparelho?"}</h1>
      <p className="max-w-sm text-body-md text-text-muted">
        {active
          ? "Este aparelho está atendendo como totem."
          : "O aparelho passa a só fazer pedidos para retirada, com pagamento no caixa. Se o painel estiver aberto aqui, ele será desconectado."}
      </p>
      {error && <p role="alert" className="text-body-md font-semibold text-red">{error}</p>}
      {active ? (
        <>
          <button type="button" onClick={() => resetKiosk(slug)} className={`${BIG} bg-primary text-white`}>
            Ir para o cardápio
          </button>
          <button type="button" onClick={() => clearTableContext(slug)} className={`${BIG} border border-border text-graphite`}>
            Desligar o totem
          </button>
        </>
      ) : (
        <button type="button" disabled={busy} onClick={() => void activate()} className={`${BIG} bg-primary text-white`}>
          {busy ? "Ligando..." : "Ligar o totem"}
        </button>
      )}
    </div>
  );
}
