"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { ChevronDown, MapPin } from "lucide-react";
import { useBag } from "@/contexts/BagContext";
import { lookupDeliveryAction } from "@/lib/actions/deliveryLookup";
import { buildOrderItemsPayload } from "@/lib/checkout";
import { describeDelivery, type DeliveryLookupResult } from "@/lib/deliveryLookup";
import { fieldAfterCepLookup, formatCepInput, isCompleteCep, lookupCep } from "@/lib/cep";
import { AddressField } from "./AddressField";

const OFFLINE: DeliveryLookupResult = { status: "error", message: "Não foi possível consultar agora. Confira sua conexão." };
const EMPTY = { zip: "", street: "", number: "", neighborhood: "", city: "", state: "" };

/** "Entrega no meu endereço?" (opcional). O endereço fica só na tela: não vai para a URL nem para o armazenamento do aparelho. */
export function DeliveryLookup({
  slug,
  needsDistance,
  servicePickup,
  storeOpen,
}: {
  slug: string;
  needsDistance: boolean;
  servicePickup: boolean;
  storeOpen: boolean;
}) {
  const { items } = useBag();
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState(EMPTY);
  const [cepNotice, setCepNotice] = useState("");
  const [answer, setAnswer] = useState<{ key: string; result: DeliveryLookupResult } | null>(null);
  const [pending, startTransition] = useTransition();
  const cepRequest = useRef(0);
  const addressFromCep = useRef({ street: "", neighborhood: "" });

  const payload = buildOrderItemsPayload(items);
  const key = JSON.stringify([address, payload]);
  // Resposta de outro endereço ou de outra sacola não fica na tela.
  const result = answer?.key === key ? answer.result : null;

  const field = (name: keyof typeof EMPTY) => ({
    value: address[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setAddress((a) => ({ ...a, [name]: e.target.value })),
  });

  async function changeZip(raw: string) {
    const zip = formatCepInput(raw);
    setAddress((a) => ({ ...a, zip }));
    const request = ++cepRequest.current;
    if (!isCompleteCep(zip)) return setCepNotice("");
    setCepNotice("Buscando endereço...");
    const found = await lookupCep(zip);
    if (request !== cepRequest.current) return;
    if (!found.ok) return setCepNotice("Não achamos este CEP. Preencha o endereço à mão.");
    const previous = addressFromCep.current;
    addressFromCep.current = { street: found.address.street, neighborhood: found.address.neighborhood };
    setAddress((a) => ({
      ...a,
      street: fieldAfterCepLookup({ found: found.address.street, current: a.street, previousFromCep: previous.street }),
      neighborhood: fieldAfterCepLookup({ found: found.address.neighborhood, current: a.neighborhood, previousFromCep: previous.neighborhood }),
      city: found.address.city,
      state: found.address.state,
    }));
    setCepNotice("");
  }

  function consult() {
    startTransition(async () => {
      const next = await lookupDeliveryAction({ slug, address, items: payload }).catch(() => OFFLINE);
      setAnswer({ key, result: next });
    });
  }

  const description = result?.status === "ok" ? describeDelivery(result) : null;

  return (
    <section className="mx-3.5 mt-3 rounded-xl border border-border bg-surface-card">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="consulta-entrega"
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3.5 py-2.5 text-left text-label-lg text-graphite"
      >
        <MapPin className="h-4 w-4 shrink-0 text-primary" aria-hidden />
        <span className="flex-1">Entrega no meu endereço?</span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-text-muted ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>

      {open && (
        <form
          id="consulta-entrega"
          className="space-y-3 border-t border-border p-3.5"
          onSubmit={(e) => {
            e.preventDefault();
            consult();
          }}
        >
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            <AddressField id="consulta-cep" label="CEP" wrapper="col-span-3 sm:col-span-2" autoComplete="postal-code" inputMode="numeric" maxLength={9} placeholder="00000-000" value={address.zip} onChange={(e) => changeZip(e.target.value)} />
            {needsDistance && (
              <>
                <AddressField id="consulta-rua" label="Rua" wrapper="col-span-2 sm:col-span-3" autoComplete="address-line1" required {...field("street")} />
                <AddressField id="consulta-numero" label="Número" autoComplete="off" required {...field("number")} />
              </>
            )}
            <AddressField id="consulta-bairro" label="Bairro" wrapper="col-span-3" autoComplete="address-level3" required {...field("neighborhood")} />
            {needsDistance && (
              <>
                <AddressField id="consulta-cidade" label="Cidade" wrapper="col-span-2" autoComplete="address-level2" required {...field("city")} />
                <AddressField id="consulta-uf" label="UF" autoComplete="address-level1" maxLength={2} className="uppercase" {...field("state")} />
              </>
            )}
          </div>
          {cepNotice && <p className="text-body-sm text-text-muted">{cepNotice}</p>}

          <button
            type="submit"
            disabled={pending}
            className="flex min-h-11 w-full items-center justify-center rounded-xl bg-primary px-5 text-label-lg text-white hover:bg-primary-container disabled:opacity-60 sm:w-auto"
          >
            {pending ? "Consultando..." : "Consultar"}
          </button>

          <div role="status" className="text-body-sm text-graphite">
            {description && result?.status === "ok" && (
              <div className="space-y-1">
                <p className="text-body-md font-semibold">{description.headline}</p>
                {result.bagNote && <p>{result.bagNote}</p>}
                {description.notes.map((note) => (
                  <p key={note} className="text-text-muted">{note}</p>
                ))}
              </div>
            )}
            {result?.status === "out_of_area" && (
              <div className="space-y-1">
                <p className="text-body-md font-semibold">Este endereço fica fora da área de entrega.</p>
                {!servicePickup ? (
                  <p className="text-text-muted">Esta loja não tem retirada pela internet.</p>
                ) : items.length > 0 && storeOpen ? (
                  <>
                    <p className="text-text-muted">Você pode retirar na loja. A sua sacola continua como está.</p>
                    <Link href={`/loja/${slug}/checkout?modo=retirada`} className="inline-flex min-h-11 items-center font-bold text-primary underline">
                      Finalizar para retirada
                    </Link>
                  </>
                ) : (
                  <p className="text-text-muted">Você pode retirar na loja: é só marcar “Retirada” ao finalizar o pedido.</p>
                )}
              </div>
            )}
            {result?.status === "incomplete" && <p>Preencha rua, número, bairro e cidade para calcular a distância.</p>}
            {result?.status === "unavailable" && <p>A consulta não está disponível agora. A taxa aparece ao finalizar o pedido.</p>}
            {result?.status === "error" && (
              <>
                <p>{result.message}</p>
                <button type="button" onClick={consult} disabled={pending} className="min-h-11 font-bold text-primary underline">
                  Tentar de novo
                </button>
              </>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
