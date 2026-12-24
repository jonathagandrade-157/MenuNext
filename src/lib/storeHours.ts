/**
 * Fonte única de verdade para "a loja está dentro do horário de funcionamento?".
 *
 * Vitrine, página de produto, sacola e checkout chegam aqui por `computeStoreOpenState` (src/lib/store.ts).
 * A regra não depende do TZ do servidor: o relógio é lido no fuso da loja (hoje sempre America/Sao_Paulo,
 * porque `restaurants` ainda não tem coluna de fuso; o parâmetro `timeZone` já permite fuso por loja).
 *
 * Regras (espelhadas na proposta de SQL para `create_order`, ver docs/operacao/horarios-de-funcionamento.md):
 *  - Período normal (fecha depois de abrir, ex.: 10:00–23:00): aberto em [abertura, fechamento) do próprio dia.
 *    Abertura inclusiva, fechamento exclusivo: às 23:00:00 exatas já está fechado.
 *  - Período que atravessa a meia-noite (fecha antes de abrir, ex.: 18:00–02:00 na sexta): aberto de sexta 18:00
 *    até sábado 02:00 (exclusivo). Depois da meia-noite vale o período cadastrado no DIA ANTERIOR; o período do
 *    próprio dia só começa na abertura dele.
 *  - Abertura igual ao fechamento (ex.: 00:00–00:00): 24 horas a partir da abertura (00:00–00:00 = o dia todo).
 *  - Fechamento "24:00" (o tipo `time` do Postgres aceita): fecha à meia-noite do próprio dia.
 *  - Dia sem período cadastrado: fechado naquele dia (salvo a cauda de um período do dia anterior).
 *  - Loja sem nenhum período: fechada.
 *  - Período inválido (dia fora de 0..6, horário que não é HH:MM[:SS] válido, abertura "24:00"): ignorado — nunca
 *    abre a loja. Se todos forem inválidos, a loja fica fechada (falha fechada).
 *  - Fuso inválido: fechada (falha fechada), em vez de derrubar a página.
 */
import { SAO_PAULO_TIME_ZONE, getLocalClock } from "@/lib/timezone";

/** Fuso usado enquanto não existe fuso por loja. */
export const DEFAULT_STORE_TIME_ZONE = SAO_PAULO_TIME_ZONE;

const SECONDS_PER_DAY = 24 * 3600;

export type OpeningPeriod = { day_of_week: number; opens_at: string; closes_at: string };

type ValidPeriod = { day: number; opens: number; closes: number };

const TIME_PATTERN = /^(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/;

/** Segundos desde a meia-noite para "HH:MM" ou "HH:MM:SS" (formato do Postgres). "24:00[:00]" vira 86400. */
export function parseTimeOfDay(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = TIME_PATTERN.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = match[3] === undefined ? 0 : Number(match[3]);
  if (hours === 24 && minutes === 0 && seconds === 0) return SECONDS_PER_DAY;
  if (hours > 23 || minutes > 59 || seconds > 59) return null;
  return hours * 3600 + minutes * 60 + seconds;
}

function toValidPeriod(period: OpeningPeriod): ValidPeriod | null {
  const day = period?.day_of_week;
  if (!Number.isInteger(day) || day < 0 || day > 6) return null;
  const opens = parseTimeOfDay(period.opens_at);
  const closes = parseTimeOfDay(period.closes_at);
  if (opens === null || closes === null || opens === SECONDS_PER_DAY) return null;
  return { day, opens, closes };
}

/** O período cobre o instante local (dia da semana + segundos do dia)? */
function periodCovers(period: ValidPeriod, dayOfWeek: number, secondsOfDay: number): boolean {
  const previousDay = (dayOfWeek + 6) % 7;
  if (period.closes > period.opens) {
    return period.day === dayOfWeek && secondsOfDay >= period.opens && secondsOfDay < period.closes;
  }
  // Atravessa a meia-noite (closes < opens) ou 24 horas (closes === opens): começa no próprio dia e termina
  // no dia seguinte, no horário de fechamento.
  if (period.day === dayOfWeek && secondsOfDay >= period.opens) return true;
  return period.day === previousDay && secondsOfDay < period.closes;
}

/**
 * `true` se `now`, lido no fuso `timeZone`, cai em algum período válido. Puro: o relógio vem de fora.
 */
export function isWithinBusinessHours(
  periods: readonly OpeningPeriod[],
  now: Date,
  timeZone: string = DEFAULT_STORE_TIME_ZONE
): boolean {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) return false;
  let clock: { dayOfWeek: number; secondsOfDay: number };
  try {
    clock = getLocalClock(now, timeZone);
  } catch {
    return false;
  }
  for (const raw of periods ?? []) {
    const period = toValidPeriod(raw);
    if (period && periodCovers(period, clock.dayOfWeek, clock.secondsOfDay)) return true;
  }
  return false;
}
