import { Card } from "@/components/ui/Card";
import type { PaymentSplit } from "@/lib/dashboard";

const LABELS: Record<keyof PaymentSplit, string> = { pix: "Pix", cash: "Dinheiro", card: "Cartão", tab: "Mesa (conta aberta)", ifood: "Pago no iFood" };

export function PaymentSplitCard({ split }: { split: PaymentSplit }) {
  // Soma todas as formas: deixar uma de fora esvazia o card ou passa de 100%.
  const total = Object.values(split).reduce((sum, method) => sum + method.count, 0);

  return (
    <Card className="p-5">
      <h2 className="text-body-lg font-bold text-graphite">Formas de pagamento hoje</h2>

      {total === 0 ? (
        <p className="mt-3 text-body-md text-text-muted">Nenhum pedido hoje ainda.</p>
      ) : (
        <div className="mt-3 space-y-2">
          {(Object.keys(LABELS) as (keyof PaymentSplit)[]).filter((method) => method !== "ifood" || split.ifood.count > 0).map((method) => {
            const percent = Math.round((split[method].count / total) * 100);
            return (
              <div key={method}>
                <div className="flex items-center justify-between text-body-md">
                  <span className="font-medium text-graphite">{LABELS[method]}</span>
                  <span className="text-text-muted">{percent}%</span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-subdued">
                  <div className="h-full bg-primary" style={{ width: `${percent}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}
