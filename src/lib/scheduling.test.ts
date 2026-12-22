import { describe, expect, it } from "vitest";
import { DEFAULT_SCHEDULING, formatScheduled, groupSlots, isInKitchen, validateScheduling } from "./scheduling";

describe("retirada agendada", () => {
  it("começa desligada e a configuração padrão é válida", () => {
    expect(DEFAULT_SCHEDULING.enabled).toBe(false);
    expect(validateScheduling(DEFAULT_SCHEDULING)).toBeNull();
    expect(validateScheduling({ ...DEFAULT_SCHEDULING, capacity: 0 })).toContain("1 a 100");
    expect(validateScheduling({ ...DEFAULT_SCHEDULING, closedDates: ["25/12"] })).toContain("dias");
  });

  it("agrupa as janelas pelo dia de São Paulo, não pelo dia em UTC", () => {
    const now = new Date("2030-03-05T23:00:00-03:00"); // já é dia 6 em UTC
    const days = groupSlots(
      [
        { start: "2030-03-05T23:30:00-03:00", end: "2030-03-06T00:00:00-03:00" },
        { start: "2030-03-06T00:00:00-03:00", end: "2030-03-06T00:30:00-03:00" },
      ],
      now
    );
    expect(days.map((d) => d.label)).toEqual(["Hoje", "Amanhã"]);
    expect(days[0].slots[0].label).toBe("23:30–00:00");
    expect(formatScheduled("2030-03-05T22:00:00Z")).toBe("05/03 às 19:00");
  });

  it("só entra na cozinha na hora", () => {
    const at = "2030-03-05T12:00:00Z";
    expect(isInKitchen({}, null)).toBe(true);
    expect(isInKitchen({ kitchen_at: at }, null)).toBe(false);
    expect(isInKitchen({ kitchen_at: at }, new Date("2030-03-05T11:59:00Z"))).toBe(false);
    expect(isInKitchen({ kitchen_at: at }, new Date(at))).toBe(true);
    expect(isInKitchen({ kitchen_at: at, status: "confirmed" }, new Date("2030-03-05T11:00:00Z"))).toBe(false);
    expect(isInKitchen({ kitchen_at: at, status: "preparing" }, new Date("2030-03-05T11:00:00Z"))).toBe(true);
  });
});
