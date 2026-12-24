import { CART_REMINDER_UNIT_COST_BRL } from "@/lib/cartReminders";
import { formatCurrencyBRL } from "@/lib/orders";

/** JON-216: só aparece com os lembretes ligados (hoje simulados). */
export function CartReminderCard({ sent, recovered }: { sent: number; recovered: number }) {
  return (
    <section className="rounded-2xl border border-border bg-surface-card p-5">
      <h2 className="text-headline-sm text-graphite">Lembretes de carrinho (simulação, 30 dias)</h2>
      <p className="mt-2 text-body-md text-graphite">
        {sent} lembrete(s) · {recovered} pedido(s) recuperado(s) · custo estimado {formatCurrencyBRL(sent * CART_REMINDER_UNIT_COST_BRL)}
      </p>
      <p className="text-body-sm text-text-muted">Nenhuma mensagem real é enviada. O custo é uma referência não conferida.</p>
    </section>
  );
}
