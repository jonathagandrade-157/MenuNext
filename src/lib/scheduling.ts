/** Retirada agendada (JON-206): regras puras compartilhadas entre a loja e o painel. */
import { SAO_PAULO_TIME_ZONE } from "./timezone";

export type ScheduleSlot = { start: string; end: string };

export const SLOT_MINUTES_OPTIONS = [15, 30, 60] as const;

export type SchedulingSettings = {
  enabled: boolean;
  slotMinutes: number;
  capacity: number;
  minNoticeMinutes: number;
  maxDaysAhead: number;
  kitchenLeadMinutes: number;
  closedDates: string[];
};

export const DEFAULT_SCHEDULING: SchedulingSettings = {
  enabled: false,
  slotMinutes: 30,
  capacity: 4,
  minNoticeMinutes: 60,
  maxDaysAhead: 2,
  kitchenLeadMinutes: 30,
  closedDates: [],
};

const within = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;

export function validateScheduling(s: SchedulingSettings): string | null {
  if (!(SLOT_MINUTES_OPTIONS as readonly number[]).includes(s.slotMinutes)) return "Escolha o tamanho da janela.";
  if (!within(s.capacity, 1, 100)) return "Pedidos por janela: de 1 a 100.";
  if (!within(s.minNoticeMinutes, 30, 1440)) return "Antecedência mínima: de 30 a 1440 minutos.";
  if (!within(s.maxDaysAhead, 1, 14)) return "Dias à frente: de 1 a 14.";
  if (!within(s.kitchenLeadMinutes, 0, 240)) return "Envio para a cozinha: de 0 a 240 minutos antes.";
  if (s.closedDates.length > 60 || s.closedDates.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d))) return "Confira os dias sem agendamento (no máximo 60).";
  return null;
}

const fmt = (date: Date, options: Intl.DateTimeFormatOptions) => date.toLocaleString("pt-BR", { timeZone: SAO_PAULO_TIME_ZONE, ...options });
const dayKey = (date: Date) => fmt(date, { year: "numeric", month: "2-digit", day: "2-digit" });
export const slotTime = (iso: string) => fmt(new Date(iso), { hour: "2-digit", minute: "2-digit" });

/** "23/12 às 19:00" — para confirmação, painel e comanda. */
export function formatScheduled(iso: string): string {
  return `${fmt(new Date(iso), { day: "2-digit", month: "2-digit" })} às ${slotTime(iso)}`;
}

export type SlotDay = { key: string; label: string; slots: { value: string; label: string }[] };

export function groupSlots(slots: ScheduleSlot[], now: Date = new Date()): SlotDay[] {
  const today = dayKey(now);
  const tomorrow = dayKey(new Date(now.getTime() + 24 * 60 * 60 * 1000));
  const days = new Map<string, SlotDay>();
  for (const slot of slots) {
    const start = new Date(slot.start);
    const key = dayKey(start);
    let day = days.get(key);
    if (!day) {
      const label = key === today ? "Hoje" : key === tomorrow ? "Amanhã" : fmt(start, { weekday: "short", day: "2-digit", month: "2-digit" });
      day = { key, label, slots: [] };
      days.set(key, day);
    }
    day.slots.push({ value: slot.start, label: `${slotTime(slot.start)}–${slotTime(slot.end)}` });
  }
  return [...days.values()];
}

/**
 * Pedido agendado só entra na fila da cozinha na hora (`kitchen_at`); os demais, sempre. Se a equipe já iniciou o
 * preparo (ou passou disso), ele vai para a fila independentemente do horário.
 */
export function isInKitchen(order: { kitchen_at?: string | null; status?: string }, now: Date | null): boolean {
  if (!order.kitchen_at) return true;
  if (order.status && order.status !== "received" && order.status !== "confirmed") return true;
  return now !== null && Date.parse(order.kitchen_at) <= now.getTime();
}

export function friendlySchedulingError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("pickup_required")) return "Ligue a retirada no local (menu Delivery) antes de ativar o agendamento.";
  if (m.includes("not_authorized") || m.includes("not_authenticated")) return "Só o dono da loja muda o agendamento.";
  return "Não foi possível salvar o agendamento. Tente novamente.";
}
