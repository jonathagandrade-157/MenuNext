import { afterEach, describe, expect, it } from "vitest";
import { computeStoreOpenState } from "./store";
import { isWithinBusinessHours, parseTimeOfDay, type OpeningPeriod } from "./storeHours";
import { getLocalClock } from "./timezone";

// Datas fixas. Brasília = UTC-3 o ano todo (sem horário de verão desde 2019).
// 2026-12-09 quarta (3), 10 quinta (4), 11 sexta (5), 12 sábado (6), 13 domingo (0), 14 segunda (1).
function brt(day: number, hours: number, minutes = 0, seconds = 0): Date {
  return new Date(Date.UTC(2026, 11, day, hours + 3, minutes, seconds));
}
const WED = 9;
const THU = 10;
const FRI = 11;
const SAT = 12;
const SUN = 13;
const MON = 14;

function every(opens: string, closes: string): OpeningPeriod[] {
  return [0, 1, 2, 3, 4, 5, 6].map((day_of_week) => ({ day_of_week, opens_at: opens, closes_at: closes }));
}
function on(day_of_week: number, opens: string, closes: string): OpeningPeriod {
  return { day_of_week, opens_at: opens, closes_at: closes };
}
const open = (periods: readonly OpeningPeriod[], at: Date) => isWithinBusinessHours(periods, at);

const ORIGINAL_TZ = process.env.TZ;
afterEach(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

describe("relógio local (getLocalClock)", () => {
  it("lê dia da semana e hora em America/Sao_Paulo, não no fuso do processo", () => {
    expect(getLocalClock(brt(WED, 12, 30), "America/Sao_Paulo")).toEqual({ dayOfWeek: 3, secondsOfDay: 12 * 3600 + 30 * 60 });
    // 22:30 de quarta em Brasília já é quinta em UTC.
    expect(getLocalClock(brt(WED, 22, 30), "America/Sao_Paulo")).toEqual({ dayOfWeek: 3, secondsOfDay: 22 * 3600 + 30 * 60 });
    expect(getLocalClock(brt(WED, 22, 30), "UTC").dayOfWeek).toBe(4);
  });
});

describe("F02 — horário de Brasília, nunca o relógio do servidor", () => {
  const hours = every("10:00", "23:00");

  it("aberta às 12:30 de Brasília", () => {
    expect(open(hours, brt(WED, 12, 30))).toBe(true);
  });

  it("aberta às 22:30 de Brasília (já é o dia seguinte em UTC)", () => {
    expect(open(hours, brt(WED, 22, 30))).toBe(true);
  });

  it("caso da auditoria: loja 11:00–15:00, 12:30 de Brasília (15:30 UTC) está aberta", () => {
    expect(open(every("11:00", "15:00"), brt(WED, 12, 30))).toBe(true);
  });

  it("fechada antes de abrir e depois de fechar", () => {
    expect(open(hours, brt(WED, 9, 59, 59))).toBe(false);
    expect(open(hours, brt(WED, 23, 30))).toBe(false);
  });

  it("exatamente na abertura: aberta (abertura inclusiva)", () => {
    expect(open(hours, brt(WED, 10, 0, 0))).toBe(true);
  });

  it("exatamente no fechamento: fechada (fechamento exclusivo); um segundo antes, aberta", () => {
    expect(open(hours, brt(WED, 23, 0, 0))).toBe(false);
    expect(open(hours, brt(WED, 22, 59, 59))).toBe(true);
  });

  it("o resultado é idêntico com o processo em UTC, São Paulo, Tóquio e Los Angeles", () => {
    const periods = [on(5, "18:00", "02:00"), on(6, "18:00", "02:00"), on(3, "10:00", "23:00"), on(3, "11:00", "15:00")];
    const instants = [
      brt(WED, 9, 59, 59), brt(WED, 10), brt(WED, 12, 30), brt(WED, 22, 30), brt(WED, 23),
      brt(FRI, 17, 59), brt(FRI, 18), brt(FRI, 23, 59), brt(SAT, 0), brt(SAT, 1, 59), brt(SAT, 2),
      brt(SAT, 18), brt(SUN, 1, 30), brt(SUN, 2), brt(MON, 1),
    ];
    const results: Record<string, boolean[]> = {};
    for (const tz of ["UTC", "America/Sao_Paulo", "Asia/Tokyo", "America/Los_Angeles"]) {
      process.env.TZ = tz;
      results[tz] = instants.map((at) => open(periods, at));
    }
    expect(results["America/Sao_Paulo"]).toEqual(results.UTC);
    expect(results["Asia/Tokyo"]).toEqual(results.UTC);
    expect(results["America/Los_Angeles"]).toEqual(results.UTC);
    expect(results.UTC).toEqual([false, true, true, true, false, false, true, true, true, true, false, true, true, false, false]);
  });

  it("o fuso pode ser outro por loja no futuro (America/Manaus = UTC-4)", () => {
    // 22:30 de Brasília = 21:30 em Manaus; 23:30 de Brasília = 22:30 em Manaus.
    expect(isWithinBusinessHours(every("10:00", "22:00"), brt(WED, 22, 30), "America/Manaus")).toBe(true);
    expect(isWithinBusinessHours(every("10:00", "22:00"), brt(WED, 23, 30), "America/Manaus")).toBe(false);
  });
});

describe("F11 — período que atravessa a meia-noite", () => {
  const friday = [on(5, "18:00", "02:00")];

  it("sexta 18:00–02:00: fechada antes, aberta na abertura e antes da meia-noite", () => {
    expect(open(friday, brt(FRI, 17, 59, 59))).toBe(false);
    expect(open(friday, brt(FRI, 18, 0, 0))).toBe(true);
    expect(open(friday, brt(FRI, 23, 59, 59))).toBe(true);
  });

  it("depois da meia-noite vale o período de sexta, até 02:00 de sábado (exclusivo)", () => {
    expect(open(friday, brt(SAT, 0, 0, 0))).toBe(true);
    expect(open(friday, brt(SAT, 1, 59, 59))).toBe(true);
    expect(open(friday, brt(SAT, 2, 0, 0))).toBe(false);
  });

  it("sábado à noite não herda o período de sexta", () => {
    expect(open(friday, brt(SAT, 18, 30))).toBe(false);
  });

  it("período só no sábado: a madrugada de sábado (cauda de sexta) fica fechada", () => {
    const saturday = [on(6, "18:00", "02:00")];
    expect(open(saturday, brt(SAT, 1))).toBe(false);
    expect(open(saturday, brt(SAT, 19))).toBe(true);
    expect(open(saturday, brt(SUN, 1))).toBe(true);
  });

  it("transição sexta → sábado → domingo, com domingo sem expediente", () => {
    const week = [on(5, "18:00", "02:00"), on(6, "18:00", "02:00")];
    expect(open(week, brt(SAT, 1))).toBe(true); // cauda de sexta
    expect(open(week, brt(SAT, 12))).toBe(false);
    expect(open(week, brt(SAT, 20))).toBe(true);
    expect(open(week, brt(SUN, 1, 30))).toBe(true); // cauda de sábado, mesmo com domingo fechado
    expect(open(week, brt(SUN, 2))).toBe(false);
    expect(open(week, brt(SUN, 20))).toBe(false);
    expect(open(week, brt(MON, 1))).toBe(false);
  });

  it("virada de semana: domingo 23:00–01:00 cobre a madrugada de segunda", () => {
    const sunday = [on(0, "23:00", "01:00")];
    expect(open(sunday, brt(SUN, 23, 30))).toBe(true);
    expect(open(sunday, brt(MON, 0, 30))).toBe(true);
    expect(open(sunday, brt(MON, 1))).toBe(false);
  });

  it("abertura igual ao fechamento = 24 horas a partir da abertura", () => {
    const allDay = [on(3, "00:00", "00:00")];
    expect(open(allDay, brt(WED, 0))).toBe(true);
    expect(open(allDay, brt(WED, 23, 59, 59))).toBe(true);
    expect(open(allDay, brt(THU, 0))).toBe(false);
    const fromTen = [on(3, "10:00", "10:00")];
    expect(open(fromTen, brt(WED, 9, 59))).toBe(false);
    expect(open(fromTen, brt(WED, 10))).toBe(true);
    expect(open(fromTen, brt(THU, 9, 59, 59))).toBe(true);
    expect(open(fromTen, brt(THU, 10))).toBe(false);
  });

  it("fechamento 24:00 encerra à meia-noite do próprio dia", () => {
    const untilMidnight = [on(3, "18:00", "24:00:00")];
    expect(open(untilMidnight, brt(WED, 23, 59, 59))).toBe(true);
    expect(open(untilMidnight, brt(THU, 0))).toBe(false);
  });

  it("aceita o formato HH:MM:SS devolvido pelo Postgres", () => {
    expect(open([on(5, "18:00:00", "02:00:00")], brt(SAT, 1))).toBe(true);
  });
});

describe("sem expediente e dados inválidos (falha fechada)", () => {
  it("dia sem expediente: fechada o dia inteiro", () => {
    const weekdays = [1, 2, 3, 4, 5].map((d) => on(d, "10:00", "23:00"));
    expect(open(weekdays, brt(SUN, 12))).toBe(false);
    expect(open(weekdays, brt(MON, 12))).toBe(true);
  });

  it("loja sem nenhum período: fechada", () => {
    expect(open([], brt(WED, 12))).toBe(false);
  });

  it("períodos inválidos são ignorados e nunca abrem a loja", () => {
    const invalid = [
      on(7, "10:00", "23:00"),
      on(-1, "10:00", "23:00"),
      on(3.5, "10:00", "23:00"),
      on(3, "25:00", "23:00"),
      on(3, "10:60", "23:00"),
      on(3, "abc", "23:00"),
      on(3, "24:00", "02:00"),
      { day_of_week: 3, opens_at: null, closes_at: "23:00" } as unknown as OpeningPeriod,
    ];
    expect(open(invalid, brt(WED, 12))).toBe(false);
    // Um período válido no meio dos inválidos continua valendo.
    expect(open([...invalid, on(3, "10:00", "23:00")], brt(WED, 12))).toBe(true);
  });

  it("fuso inválido ou data inválida: fechada, sem derrubar a página", () => {
    expect(isWithinBusinessHours(every("00:00", "00:00"), brt(WED, 12), "Fuso/Inexistente")).toBe(false);
    expect(isWithinBusinessHours(every("00:00", "00:00"), new Date(Number.NaN))).toBe(false);
  });

  it("parseTimeOfDay", () => {
    expect(parseTimeOfDay("00:00")).toBe(0);
    expect(parseTimeOfDay("18:30:15")).toBe(18 * 3600 + 30 * 60 + 15);
    expect(parseTimeOfDay("24:00")).toBe(86400);
    expect(parseTimeOfDay("24:01")).toBeNull();
    expect(parseTimeOfDay("9:00")).toBeNull();
    expect(parseTimeOfDay(900)).toBeNull();
  });
});

describe("computeStoreOpenState usa a mesma regra", () => {
  it("status da loja vence o horário; ativo segue isWithinBusinessHours", () => {
    const hours = every("10:00", "23:00");
    expect(computeStoreOpenState("paused", hours, brt(WED, 12))).toEqual({ status: "paused" });
    expect(computeStoreOpenState("closed", hours, brt(WED, 12))).toEqual({ status: "closed_permanently" });
    expect(computeStoreOpenState("draft", hours, brt(WED, 12))).toEqual({ status: "closed_permanently" });
    expect(computeStoreOpenState("active", hours, brt(WED, 22, 30))).toEqual({ status: "open" });
    expect(computeStoreOpenState("active", hours, brt(WED, 23, 30))).toEqual({ status: "closed_hours" });
  });
});
