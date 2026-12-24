/** Um único pedido fictício, repetido nas telas da página inicial: a promessa do produto é que o que o
 * cliente escolhe é o que a cozinha lê. Loja, itens e valores são inventados. */
export const PEDIDO_EXEMPLO = {
  loja: "Lanchonete Exemplo",
  numero: 27,
  itens: [
    { quantidade: 2, nome: "X-Burger", detalhe: "com bacon", valor: "R$ 58,00" },
    { quantidade: 1, nome: "Refrigerante", detalhe: "lata", valor: "R$ 6,00" },
  ],
  entrega: "R$ 5,00",
  total: "R$ 69,00",
} as const;

/** Borda de baixo picotada, só com CSS. */
const PICOTE = `polygon(0 0, 100% 0, ${Array.from({ length: 41 }, (_, i) => `${100 - i * 2.5}% ${i % 2 === 0 ? "calc(100% - 8px)" : "100%"}`).join(", ")})`;

export function Comanda({ className = "" }: { className?: string }) {
  const pedido = PEDIDO_EXEMPLO;
  return (
    <figure className={className}>
      <div className="bg-surface-card px-6 pb-9 pt-6 text-graphite md:rotate-2" style={{ clipPath: PICOTE }}>
        <div className="flex items-end justify-between gap-4 border-b-2 border-dashed border-graphite/30 pb-4">
          <div className="text-sm">
            <p>{pedido.loja}</p>
            <p className="font-semibold">Entrega</p>
          </div>
          <p className="text-5xl font-extrabold leading-none tabular-nums">#{pedido.numero}</p>
        </div>
        <ul className="space-y-4 border-b-2 border-dashed border-graphite/30 py-5">
          {pedido.itens.map((item) => (
            <li key={item.nome} className="flex gap-3">
              <span className="text-xl font-extrabold tabular-nums">{item.quantidade}x</span>
              <span className="flex-1">
                <span className="block text-xl font-bold">{item.nome}</span>
                <span className="block text-sm">{item.detalhe}</span>
              </span>
              <span className="pt-1 text-sm tabular-nums">{item.valor}</span>
            </li>
          ))}
        </ul>
        <dl className="space-y-1 pt-4 text-sm">
          <div className="flex justify-between">
            <dt>Taxa de entrega</dt>
            <dd className="tabular-nums">{pedido.entrega}</dd>
          </div>
          <div className="flex justify-between text-xl font-extrabold">
            <dt>Total</dt>
            <dd className="tabular-nums">{pedido.total}</dd>
          </div>
        </dl>
      </div>
      <figcaption className="mt-5 text-sm text-white/80">Exemplo com loja e pedido fictícios.</figcaption>
    </figure>
  );
}
