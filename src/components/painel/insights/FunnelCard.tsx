import { FUNNEL_WINDOW_DAYS, funnelShare, type OrderFunnel } from "@/lib/funnel";

/** Onde o cliente desiste (JON-210). */
export function FunnelCard({ funnel }: { funnel: OrderFunnel }) {
  const steps = [
    ["Visitas", funnel.visits],
    ["Montaram sacola", funnel.bags],
    ["Chegaram ao checkout", funnel.checkouts],
    ["Fizeram pedido", funnel.orders],
  ] as const;
  const reasons = [
    ["Fora da área de entrega", funnel.outOfArea],
    ["Item indisponível", funnel.unavailable],
    ["Falha ao enviar o pedido", funnel.failure],
    ["Saíram sem motivo conhecido", funnel.unclassified],
  ] as const;

  return (
    <section className="rounded-2xl border border-border bg-surface-card p-4 shadow-card" aria-labelledby="funnel-title">
      <h2 id="funnel-title" className="text-headline-sm text-graphite">
        Funil de pedidos
      </h2>
      <p className="text-body-sm text-text-muted">Últimos {FUNNEL_WINDOW_DAYS} dias. Contagem anônima, uma por aba do navegador.</p>

      {funnel.visits === 0 ? (
        <p className="mt-3 text-body-md text-text-muted">Ainda não há visitas contadas.</p>
      ) : (
        <>
          <ul className="mt-3 space-y-2.5">
            {steps.map(([label, count]) => (
              <li key={label}>
                <div className="flex justify-between gap-2 text-body-md text-graphite">
                  <span>{label}</span>
                  <span className="font-bold">
                    {count} <span className="font-normal text-text-muted">({funnelShare(count, funnel.visits)}%)</span>
                  </span>
                </div>
                <div className="mt-1 h-2 rounded-full bg-surface-subdued" aria-hidden>
                  <div className="h-2 rounded-full bg-primary" style={{ width: `${funnelShare(count, funnel.visits)}%` }} />
                </div>
              </li>
            ))}
          </ul>
          <h3 className="mt-4 text-label-md text-graphite">Quem não comprou</h3>
          <dl className="mt-1 space-y-1">
            {reasons.map(([label, count]) => (
              <div key={label} className="flex justify-between gap-2 text-body-sm text-text-muted">
                <dt>{label}</dt>
                <dd className="font-bold text-graphite">{count}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-body-sm text-text-muted">Uma mesma visita pode ter mais de um motivo.</p>
        </>
      )}
    </section>
  );
}
