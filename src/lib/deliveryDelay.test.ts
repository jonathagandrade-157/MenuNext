import { describe, expect, it } from "vitest";
import { adjustEstimate, promisedUntil } from "./deliveryDelay";

const delay = { extraMinutes: 20, expiresAt: "2026-12-22T20:00:00Z" };

describe("prazo no pico", () => {
  it("soma o acréscimo aos dois limites", () => {
    expect(adjustEstimate(30, 45, delay)).toEqual({ min: 50, max: 65, busy: true });
    expect(adjustEstimate(30, 45, null)).toEqual({ min: 30, max: 45, busy: false });
  });

  it("não inventa prazo quando a loja não cadastrou", () => {
    expect(adjustEstimate(null, null, delay)).toBeNull();
  });

  it("horário prometido em São Paulo, inclusive virando o dia", () => {
    expect(promisedUntil("2026-12-22T17:00:00Z", 65)).toBe("15:05");
    expect(promisedUntil("2026-12-23T02:30:00Z", 65)).toBe("00:35");
  });
});
