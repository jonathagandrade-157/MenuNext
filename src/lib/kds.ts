/** Cozinha por estação (JON-211): regras puras. */
export const STATIONS = ["kitchen", "bar", "other"] as const;
export type Station = (typeof STATIONS)[number];

export const STATION_LABELS: Record<Station, string> = { kitchen: "Cozinha", bar: "Bar", other: "Outra" };

export const parseStation = (value: unknown): Station | null => ((STATIONS as readonly unknown[]).includes(value) ? (value as Station) : null);

type WithStations = { order_items: { station?: string | null }[]; stations_done?: string[] | null };

/** Estações que o pedido precisa, na ordem fixa. Vazio = loja sem estações: tudo como antes. */
export function orderStations(order: WithStations): Station[] {
  return STATIONS.filter((station) => order.order_items.some((item) => item.station === station));
}

export const isStationDone = (order: WithStations, station: Station) => (order.stations_done ?? []).includes(station);

/** Com um filtro escolhido, o pedido só aparece se tiver item daquela estação (pedido sem estação sempre aparece). */
export function showsInStation(order: WithStations, filter: Station | null): boolean {
  if (!filter) return true;
  const stations = orderStations(order);
  return stations.length === 0 || stations.includes(filter);
}

export function itemsForStation<T extends { station?: string | null }>(items: T[], filter: Station | null): T[] {
  return filter ? items.filter((item) => !item.station || item.station === filter) : items;
}
