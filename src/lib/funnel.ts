/** Funil de pedidos (JON-210): contagem própria, anônima, uma etapa por sessão e por loja. */
export const FUNNEL_STEPS = ["visit", "bag", "checkout", "order", "out_of_area", "unavailable", "failure"] as const;
export type FunnelStep = (typeof FUNNEL_STEPS)[number];

export const FUNNEL_WINDOW_DAYS = 30;

export const isFunnelStep = (value: unknown): value is FunnelStep => (FUNNEL_STEPS as readonly unknown[]).includes(value);

export type OrderFunnel = {
  visits: number;
  bags: number;
  checkouts: number;
  orders: number;
  outOfArea: number;
  unavailable: number;
  failure: number;
  unclassified: number;
};

/** Parte das visitas que chegou à etapa, em %. */
export const funnelShare = (count: number, visits: number) => (visits > 0 ? Math.round((count / visits) * 100) : 0);

/** A mensagem de cotação/pedido diz que o endereço está fora da área de entrega? */
export const isOutOfAreaMessage = (message: string) => /fora da [aá]rea/i.test(message);
