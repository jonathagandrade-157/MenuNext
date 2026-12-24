import { describe, expect, it } from "vitest";
import { computeStoreOpenState, deliveryFeeLabel, formatCurrencyBRL, type StoreOpenState } from "./store";
import type { BusinessHour } from "./tenant";

function hour(overrides: Partial<BusinessHour> & { day_of_week: number }): BusinessHour {
  return {
    restaurant_id: "r1",
    period_order: 1,
    opens_at: "11:00",
    closes_at: "23:00",
    ...overrides,
  };
}

// Instantes fixos em horário de Brasília (UTC-3, sem horário de verão), independentes do TZ do processo.
// 2026-09-09 é uma quarta-feira (day_of_week = 3); 2026-09-10, quinta (4).
function brasilia(day: number, hours: number, minutes = 0): Date {
  return new Date(Date.UTC(2026, 8, day, hours + 3, minutes));
}
function wednesdayAt(hours: number, minutes = 0): Date {
  return brasilia(9, hours, minutes);
}
function thursdayAt(hours: number, minutes = 0): Date {
  return brasilia(10, hours, minutes);
}

describe("computeStoreOpenState — TESTE 12 (loja fechada) e estados básicos", () => {
  it("TESTE 12: restaurante pausado é sempre 'paused', independente do horário", () => {
    const hours = [hour({ day_of_week: 3 })];
    expect(computeStoreOpenState("paused", hours, wednesdayAt(12))).toEqual<StoreOpenState>({ status: "paused" });
  });

  it("restaurante encerrado (closed) é sempre 'closed_permanently'", () => {
    const hours = [hour({ day_of_week: 3 })];
    expect(computeStoreOpenState("closed", hours, wednesdayAt(12))).toEqual<StoreOpenState>({
      status: "closed_permanently",
    });
  });

  it("restaurante em rascunho (draft) nunca aparece como aberto", () => {
    const hours = [hour({ day_of_week: 3 })];
    expect(computeStoreOpenState("draft", hours, wednesdayAt(12))).toEqual<StoreOpenState>({
      status: "closed_permanently",
    });
  });

  it("ativo dentro do horário de funcionamento do dia -> aberto", () => {
    const hours = [hour({ day_of_week: 3, opens_at: "11:00", closes_at: "23:00" })];
    expect(computeStoreOpenState("active", hours, wednesdayAt(15))).toEqual<StoreOpenState>({ status: "open" });
  });

  it("ativo antes do horário de abertura -> fechado por horário", () => {
    const hours = [hour({ day_of_week: 3, opens_at: "11:00", closes_at: "23:00" })];
    expect(computeStoreOpenState("active", hours, wednesdayAt(9))).toEqual<StoreOpenState>({ status: "closed_hours" });
  });

  it("ativo depois do horário de fechamento -> fechado por horário", () => {
    const hours = [hour({ day_of_week: 3, opens_at: "11:00", closes_at: "23:00" })];
    expect(computeStoreOpenState("active", hours, wednesdayAt(23, 30))).toEqual<StoreOpenState>({
      status: "closed_hours",
    });
  });

  it("ativo sem nenhum horário cadastrado para o dia -> fechado por horário", () => {
    const hours = [hour({ day_of_week: 4 })]; // só quinta, não quarta
    expect(computeStoreOpenState("active", hours, wednesdayAt(15))).toEqual<StoreOpenState>({
      status: "closed_hours",
    });
  });

  it("ativo sem NENHUM horário cadastrado (array vazio) -> fechado por horário, nunca 'Aberto' hardcoded", () => {
    expect(computeStoreOpenState("active", [], wednesdayAt(15))).toEqual<StoreOpenState>({ status: "closed_hours" });
  });

  it("horário que passa da meia-noite: aberto antes da meia-noite", () => {
    const hours = [hour({ day_of_week: 3, opens_at: "18:00", closes_at: "02:00" })];
    expect(computeStoreOpenState("active", hours, wednesdayAt(23))).toEqual<StoreOpenState>({ status: "open" });
  });

  it("horário que passa da meia-noite: aberto depois da meia-noite (já no dia seguinte)", () => {
    // O período de quarta 18:00–02:00 termina na QUINTA às 02:00.
    const hours = [hour({ day_of_week: 3, opens_at: "18:00", closes_at: "02:00" })];
    expect(computeStoreOpenState("active", hours, thursdayAt(1))).toEqual<StoreOpenState>({ status: "open" });
  });

  it("horário que passa da meia-noite: a madrugada do próprio dia NÃO pertence ao período que começa à noite (F11)", () => {
    // Antes da correção, quarta 01:00 era considerada aberta pelo período de quarta 18:00–02:00.
    const hours = [hour({ day_of_week: 3, opens_at: "18:00", closes_at: "02:00" })];
    expect(computeStoreOpenState("active", hours, wednesdayAt(1))).toEqual<StoreOpenState>({
      status: "closed_hours",
    });
  });

  it("horário que passa da meia-noite: fechado fora da janela", () => {
    const hours = [hour({ day_of_week: 3, opens_at: "18:00", closes_at: "02:00" })];
    expect(computeStoreOpenState("active", hours, wednesdayAt(10))).toEqual<StoreOpenState>({
      status: "closed_hours",
    });
  });

  it("múltiplos turnos no mesmo dia (almoço/jantar): aberto dentro do almoço", () => {
    const hours = [
      hour({ day_of_week: 3, period_order: 1, opens_at: "11:00", closes_at: "15:00" }),
      hour({ day_of_week: 3, period_order: 2, opens_at: "18:00", closes_at: "23:00" }),
    ];
    expect(computeStoreOpenState("active", hours, wednesdayAt(12))).toEqual<StoreOpenState>({ status: "open" });
  });

  it("múltiplos turnos no mesmo dia: fechado no intervalo entre os turnos", () => {
    const hours = [
      hour({ day_of_week: 3, period_order: 1, opens_at: "11:00", closes_at: "15:00" }),
      hour({ day_of_week: 3, period_order: 2, opens_at: "18:00", closes_at: "23:00" }),
    ];
    expect(computeStoreOpenState("active", hours, wednesdayAt(16))).toEqual<StoreOpenState>({
      status: "closed_hours",
    });
  });

  it("múltiplos turnos no mesmo dia: aberto dentro do jantar", () => {
    const hours = [
      hour({ day_of_week: 3, period_order: 1, opens_at: "11:00", closes_at: "15:00" }),
      hour({ day_of_week: 3, period_order: 2, opens_at: "18:00", closes_at: "23:00" }),
    ];
    expect(computeStoreOpenState("active", hours, wednesdayAt(19))).toEqual<StoreOpenState>({ status: "open" });
  });
});

describe("formatCurrencyBRL", () => {
  it("formata como moeda brasileira", () => {
    expect(formatCurrencyBRL(89.9)).toBe(
      (89.9).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
    );
  });
});

describe("taxa de entrega na vitrine", () => {
  const brl = (s: string) => s.replace(/\u00a0/g, " ");
  it("loja por km mostra o valor por km, não uma taxa fechada", () => {
    expect(brl(deliveryFeeLabel({ fee: 2.5, method: "per_km", neighborhoodFees: false }))).toBe("R$ 2,50 por km");
  });
  it("taxa fixa segue como valor fechado", () => {
    expect(brl(deliveryFeeLabel({ fee: 8, method: "fixed", neighborhoodFees: false }))).toBe("R$ 8,00");
  });
  it("com bairro de taxa própria, não anuncia a padrão", () => {
    expect(deliveryFeeLabel({ fee: 2.5, method: "per_km", neighborhoodFees: true })).toBe("Conforme o bairro");
  });
  it("sem taxa configurada, a combinar", () => {
    expect(deliveryFeeLabel({ fee: null, method: "per_km", neighborhoodFees: false })).toBe("A combinar");
  });
});
