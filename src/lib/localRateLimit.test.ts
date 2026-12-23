import { describe, expect, it } from "vitest";
import { localRateLimitHit } from "./localRateLimit";

const rule = { limit: 2, windowSeconds: 60 };

describe("localRateLimitHit", () => {
  it("libera até o limite, recusa depois e volta a liberar na janela seguinte", () => {
    expect(localRateLimitHit("a", rule, 0).allowed).toBe(true);
    expect(localRateLimitHit("a", rule, 1000).allowed).toBe(true);
    expect(localRateLimitHit("a", rule, 10_000)).toEqual({ allowed: false, retryAfterSeconds: 50 });
    expect(localRateLimitHit("a", rule, 60_000).allowed).toBe(true);
  });

  it("baldes são independentes", () => {
    for (let i = 0; i < 3; i++) localRateLimitHit("b", rule, 0);
    expect(localRateLimitHit("b", rule, 0).allowed).toBe(false);
    expect(localRateLimitHit("c", rule, 0).allowed).toBe(true);
  });

  it("muitos baldes: descarta o mais antigo em vez de crescer sem limite", () => {
    for (let i = 0; i < 3; i++) localRateLimitHit("velho", rule, 1_000_000);
    for (let i = 0; i < 5000; i++) localRateLimitHit(`novo${i}`, rule, 1_000_000);
    expect(localRateLimitHit("velho", rule, 1_000_000).allowed).toBe(true);
  });
});
