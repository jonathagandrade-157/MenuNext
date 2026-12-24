import { Card } from "@/components/ui/Card";
import { formatCurrencyBRL } from "@/lib/orders";
import type { EstimatedMargin } from "@/lib/dashboard";

/**
 * Margem estimada (redesign Stitch) — "estimada" porque usa o custo
 * CADASTRADO ATUAL do produto, não um snapshot histórico (order_items não
 * guarda custo no momento da venda). Quando nenhum produto vendido hoje tem
 * custo cadastrado, mostra um estado explicando em vez de uma margem falsa.
 */
export function MarginCard({ margin }: { margin: EstimatedMargin | null }) {
  return (
    <Card className="p-5">
      <h2 className="text-body-lg font-bold text-graphite">Margem estimada</h2>

      {margin === null ? (
        <p className="mt-3 text-body-md text-text-muted">
          Cadastre o custo dos produtos vendidos hoje em{" "}
          <a href="/painel/produtos" className="font-semibold text-primary hover:underline">
            Produtos
          </a>{" "}
          para ver a margem estimada aqui.
        </p>
      ) : (
        <>
          <p className="mt-2 text-headline-lg text-graphite">{margin.marginPercent.toFixed(1)}%</p>
          <p className="mt-1 text-body-sm text-text-muted">
            Faturamento com custo: {formatCurrencyBRL(margin.revenue)} • Custo: {formatCurrencyBRL(margin.cost)}
          </p>
          {margin.uncostedProducts.length > 0 && (
            <p role="note" className="mt-3 rounded-xl bg-amber/10 px-3 py-2 text-body-sm text-graphite">
              <strong>Fora da conta, sem custo:</strong> {formatCurrencyBRL(margin.uncostedRevenue)} em{" "}
              {margin.uncostedProducts.slice(0, 5).join(", ")}
              {margin.uncostedProducts.length > 5 ? ` e mais ${margin.uncostedProducts.length - 5}` : ""}.{" "}
              <a href="/painel/produtos" className="font-semibold text-primary hover:underline">
                Cadastrar custo
              </a>
            </p>
          )}
          <p className="mt-2 text-[11px] text-text-muted">
            Estimativa: usa o custo cadastrado hoje e não desconta cupom, taxa nem adicionais à parte.
          </p>
        </>
      )}
    </Card>
  );
}
