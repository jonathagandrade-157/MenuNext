"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import {
  closeTableBillAction,
  createTableAction,
  newTableCodeAction,
  setTableActiveAction,
  setTableKioskAction,
  type TableActionResult,
} from "@/lib/actions/tables";
import { PAYMENT_METHOD_LABELS } from "@/lib/checkout";
import { escapeHtml } from "@/lib/orderTicket";
import { formatCurrencyBRL, orderStatusLabel } from "@/lib/orders";
import { generateStoreQrCodeDataUrl } from "@/lib/qrcode";
import { TABLE_LABEL_MAX_LENGTH, buildTableUrl, summarizeBill, type BillOrder } from "@/lib/tables";

export type PanelTable = {
  id: string;
  label: string;
  code: string;
  isActive: boolean;
  isKiosk: boolean;
  bills: OpenBillData[];
};

export type OpenBillData = { id: string; customer: string | null; orders: BillOrder[] };

const METHODS = ["pix", "cash", "card"] as const;
const METHOD_LABEL = { pix: PAYMENT_METHOD_LABELS.pix, cash: PAYMENT_METHOD_LABELS.cash, card: "Cartão" };

/** Cartaz da mesa para imprimir (textos sempre escapados). */
async function printTableQr(storeName: string, label: string, url: string): Promise<void> {
  const qr = await generateStoreQrCodeDataUrl(url);
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Mesa ${escapeHtml(label)}</title>
<style>@page{margin:12mm}body{font-family:Arial,sans-serif;text-align:center;margin:0}h1{font-size:40px;margin:24px 0 4px}p{margin:4px 0;color:#333}img{width:320px;height:320px;margin:16px 0}</style></head>
<body><h1>Mesa ${escapeHtml(label)}</h1><p>${escapeHtml(storeName)}</p><img src="${qr}" alt="QR Code da mesa"><p>Aponte a câmera do celular e faça seu pedido</p></body></html>`;
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  frame.srcdoc = html;
  frame.onload = () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 1000);
  };
  document.body.appendChild(frame);
}

export function TablesClient({ slug, storeName, isOwner, tables }: { slug: string; storeName: string; isOwner: boolean; tables: PanelTable[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [label, setLabel] = useState("");

  // Pedidos novos aparecem sem recarregar a página à mão.
  useEffect(() => {
    const refresh = () => router.refresh();
    const timer = setInterval(refresh, 15_000);
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [router]);

  function run(action: () => Promise<TableActionResult>, after?: () => void) {
    setError(null);
    startTransition(async () => {
      const result = await action();
      if (!result.ok) setError(result.error);
      else after?.();
    });
  }

  const open = tables.flatMap((table) => table.bills.map((bill) => ({ table, bill })));

  return (
    <div className="space-y-6 p-4">
      <div>
        <h1 className="text-headline-md text-graphite">Mesas</h1>
        <p className="text-body-md text-text-muted">O cliente lê o QR da mesa e pede; o pagamento é no caixa, ao fechar a conta.</p>
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-red/20 bg-red/10 px-3.5 py-2.5 text-body-md font-semibold text-red">
          {error}
        </p>
      )}

      <section className="space-y-3">
        <h2 className="text-body-lg font-bold text-graphite">Contas abertas</h2>
        {open.length === 0 && <p className="text-body-md text-text-muted">Nenhuma mesa com conta aberta.</p>}
        <div className="grid gap-3 lg:grid-cols-2">
          {open.map(({ table, bill }) => (
            <OpenBill
              key={bill.id}
              title={bill.customer ? `${table.label} · ${bill.customer}` : `Mesa ${table.label}`}
              bill={bill}
              pending={pending}
              onClose={(method) => run(() => closeTableBillAction(bill.id, method))}
            />
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-body-lg font-bold text-graphite">QR Codes das mesas</h2>
        {isOwner && (
          <form
            className="flex max-w-md gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => createTableAction(label), () => setLabel(""));
            }}
          >
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={TABLE_LABEL_MAX_LENGTH}
              aria-label="Nome ou número da mesa"
              placeholder="Nome ou número da mesa"
              className="min-w-0 flex-1 rounded-xl border border-border bg-surface-card px-3 py-2.5 text-body-md text-graphite focus:border-primary focus:outline-none"
            />
            <Button type="submit" disabled={pending || !label.trim()}>
              Adicionar mesa
            </Button>
          </form>
        )}
        {tables.length === 0 && <p className="text-body-md text-text-muted">Nenhuma mesa cadastrada.</p>}
        <ul className="divide-y divide-border rounded-2xl border border-border bg-surface-card">
          {tables.map((table) => (
            <li key={table.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-3">
              <span className="text-body-lg font-bold text-graphite">
                Mesa {table.label}
                {!table.isActive && <span className="ml-2 text-body-sm font-normal text-text-muted">desativada</span>}
              </span>
              <span className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={!table.isActive}
                  onClick={() => void printTableQr(storeName, table.label, buildTableUrl(window.location.origin, slug, table.code))}
                >
                  Imprimir QR
                </Button>
                {table.isKiosk && (
                  <a href={`/loja/${slug}/totem/${table.code}`} target="_blank" rel="noreferrer" className="inline-flex items-center rounded-lg px-2 text-body-sm font-bold text-primary underline">
                    Abrir como totem
                  </a>
                )}
                <a
                  href={`/loja/${slug}/mesa/${table.code}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center rounded-lg px-2 text-body-sm font-bold text-primary underline"
                >
                  Abrir link
                </a>
                {isOwner && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={pending}
                      onClick={() => {
                        if (window.confirm("Gerar um QR novo? O impresso antes deixa de funcionar.")) run(() => newTableCodeAction(table.id));
                      }}
                    >
                      Trocar QR
                    </Button>
                    <Button type="button" size="sm" variant="secondary" disabled={pending} aria-pressed={table.isKiosk} onClick={() => run(() => setTableKioskAction(table.id, !table.isKiosk))}>
                      {table.isKiosk ? "Desligar totem" : "Usar como totem"}
                    </Button>
                    <Button type="button" size="sm" variant="secondary" disabled={pending} onClick={() => run(() => setTableActiveAction(table.id, !table.isActive))}>
                      {table.isActive ? "Desativar" : "Ativar"}
                    </Button>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function OpenBill({ title, bill, pending, onClose }: { title: string; bill: OpenBillData; pending: boolean; onClose: (method: (typeof METHODS)[number] | null) => void }) {
  const orders = bill.orders;
  const { total, openOrders } = summarizeBill(orders);
  const [method, setMethod] = useState<(typeof METHODS)[number] | null>(null);
  const nothingToCharge = orders.every((o) => o.status === "cancelled");

  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-headline-sm text-graphite">{title}</h3>
        <span className="text-headline-sm text-primary">{formatCurrencyBRL(total)}</span>
      </div>
      <ul className="space-y-1 text-body-sm text-text-muted">
        {orders.map((o) => (
          <li key={o.id} className="flex justify-between gap-2">
            <span>
              Pedido #{o.order_number} · {orderStatusLabel(o.status, "dine_in")}
            </span>
            <span className={o.status === "cancelled" ? "line-through" : "font-semibold text-graphite"}>{formatCurrencyBRL(Number(o.total))}</span>
          </li>
        ))}
      </ul>
      {openOrders > 0 ? (
        <p className="text-body-sm font-semibold text-amber-ink">Há pedido na cozinha. A conta fecha quando tudo estiver pronto ou cancelado.</p>
      ) : (
        <>
          {!nothingToCharge && (
            <div className="grid grid-cols-3 gap-2">
              {METHODS.map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={method === m}
                  onClick={() => setMethod(m)}
                  className={`rounded-xl border-2 px-2 py-2 text-label-md ${method === m ? "border-primary bg-primary/5 text-primary" : "border-border text-graphite"}`}
                >
                  {METHOD_LABEL[m]}
                </button>
              ))}
            </div>
          )}
          <Button
            type="button"
            className="w-full"
            disabled={pending || (!nothingToCharge && method === null)}
            onClick={() => onClose(nothingToCharge ? null : method)}
          >
            {nothingToCharge ? "Encerrar mesa sem cobrança" : `Receber ${formatCurrencyBRL(total)} e fechar`}
          </Button>
        </>
      )}
    </Card>
  );
}
