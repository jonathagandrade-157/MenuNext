import { describe, expect, it, vi } from "vitest";
import { buildCartReminderText, cartRemindersEnabled, sendCartReminders, type ClaimedReminder } from "./cartReminders";

const reminder = (phone: string): ClaimedReminder => ({ phone, token: "tok-1", store_name: "Loja", store_slug: "loja" });

describe("lembrete de carrinho (simulado)", () => {
  it("o link não leva dado pessoal", () => {
    const text = buildCartReminderText("Loja", "loja", "tok-1", "https://exemplo.invalid/");
    expect(text).toContain("https://exemplo.invalid/loja/loja/sacola");
    expect(text).toContain("https://exemplo.invalid/loja/loja/lembrete/tok-1");
    expect(text).not.toMatch(/\d{8}/);
    expect(buildCartReminderText("Loja", "loja", "tok-1", undefined)).not.toContain("http");
  });

  it("uma tentativa por carrinho, mesmo com falha", async () => {
    const send = vi.fn(async () => Promise.reject(new Error("fora")));
    expect(await sendCartReminders([reminder("11988887777"), reminder("123")], { send }, undefined)).toBe(0);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("desligado por padrão", () => {
    vi.stubEnv("CART_REMINDERS", "1");
    expect(cartRemindersEnabled()).toBe(false);
    vi.stubEnv("CART_REMINDERS", "simulado");
    expect(cartRemindersEnabled()).toBe(true);
    vi.unstubAllEnvs();
  });
});
