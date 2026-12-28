import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getPanelHours } from "./panelHours";
import { getScheduleSlots } from "./schedulePublic";

vi.mock("./schedulePublic", () => ({ getScheduleSlots: vi.fn() }));

const slots = vi.mocked(getScheduleSlots);
const store = { id: "r1", slug: "loja" };
const allDay = Array.from({ length: 7 }, (_, day) => ({ day_of_week: day, opens_at: "00:00:00", closes_at: "00:00:00", period_order: 1 }));

/** Só a cadeia usada na leitura de business_hours. */
function database(result: { data: unknown; error: unknown }): SupabaseClient {
  const query = { select: () => query, eq: () => query, order: () => query, then: (done: (value: unknown) => unknown) => done(result) };
  return { from: () => query } as unknown as SupabaseClient;
}

describe("getPanelHours", () => {
  beforeEach(() => {
    slots.mockReset().mockResolvedValue([]);
  });

  it("dentro do horário: aberta, sem consultar agendamento", async () => {
    expect(await getPanelHours(database({ data: allDay, error: null }), store)).toEqual({ outsideHours: false, canSchedule: false });
    expect(slots).not.toHaveBeenCalled();
  });

  it("fora do horário, sem agendamento", async () => {
    expect(await getPanelHours(database({ data: [], error: null }), store)).toEqual({ outsideHours: true, canSchedule: false });
  });

  it("fora do horário, com horários para agendar (a mesma conta da vitrine)", async () => {
    slots.mockResolvedValue([{ start: "2027-01-01T12:00:00Z", end: "2027-01-01T12:30:00Z" }]);
    expect(await getPanelHours(database({ data: [], error: null }), store)).toEqual({ outsideHours: true, canSchedule: true });
    expect(slots).toHaveBeenCalledWith("loja");
  });

  it("falha na leitura do horário: não lança, registra e mantém o comportamento anterior", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await getPanelHours(database({ data: null, error: { message: "indisponível" } }), store)).toEqual({ outsideHours: false, canSchedule: false });
    expect(log).toHaveBeenCalledWith(expect.stringContaining("horário"), "indisponível");
    log.mockRestore();
  });
});
