import { describe, expect, it } from "vitest";
import {
  buildGeocodableAddress,
  haversineDistanceKm,
  needsRestaurantLocation,
  roundToCents,
} from "./delivery";

describe("roundToCents", () => {
  it("arredonda para 2 casas decimais", () => {
    expect(roundToCents(10.575)).toBe(10.58);
    expect(roundToCents(4.23 * 2.5)).toBe(10.58);
    expect(roundToCents(5)).toBe(5);
  });
});

describe("haversineDistanceKm", () => {
  it("retorna 0 para o mesmo ponto", () => {
    expect(haversineDistanceKm({ lat: -23.5505, lng: -46.6333 }, { lat: -23.5505, lng: -46.6333 })).toBe(0);
  });

  it("calcula uma distância aproximada e simétrica entre dois pontos conhecidos", () => {
    // São Paulo (Praça da Sé) -> Rio de Janeiro (Cristo Redentor), ~360km em linha reta.
    const sp = { lat: -23.5505, lng: -46.6333 };
    const rj = { lat: -22.9519, lng: -43.2105 };
    const distance = haversineDistanceKm(sp, rj);
    expect(distance).toBeGreaterThan(340);
    expect(distance).toBeLessThan(370);
    expect(haversineDistanceKm(rj, sp)).toBeCloseTo(distance, 5);
  });
});

describe("needsRestaurantLocation", () => {
  it("delivery desativado: nunca precisa de localização, mesmo com raio configurado", () => {
    expect(needsRestaurantLocation({ serviceDelivery: false, method: "fixed", radiusKm: 10 })).toBe(false);
    expect(needsRestaurantLocation({ serviceDelivery: false, method: "per_km", radiusKm: null })).toBe(false);
  });

  it("BUG CORRIGIDO: taxa fixa + raio configurado precisa geocodificar o restaurante", () => {
    expect(needsRestaurantLocation({ serviceDelivery: true, method: "fixed", radiusKm: 10 })).toBe(true);
  });

  it("taxa fixa sem raio configurado continua sem exigir localização", () => {
    expect(needsRestaurantLocation({ serviceDelivery: true, method: "fixed", radiusKm: null })).toBe(false);
  });

  it("por km sempre precisa de localização, com ou sem raio", () => {
    expect(needsRestaurantLocation({ serviceDelivery: true, method: "per_km", radiusKm: 10 })).toBe(true);
    expect(needsRestaurantLocation({ serviceDelivery: true, method: "per_km", radiusKm: null })).toBe(true);
  });
});

describe("buildGeocodableAddress", () => {
  it("junta as partes preenchidas, ignorando vazias/nulas", () => {
    const address = buildGeocodableAddress({
      street: "Rua Teste",
      number: "100",
      neighborhood: "Centro",
      city: "São Paulo",
      state: "SP",
      zip: "01000-000",
    });
    expect(address).toBe("Rua Teste, 100, Centro, São Paulo, SP, 01000-000, Brasil");
  });

  it("omite complemento/estado/cep ausentes sem deixar vírgulas soltas", () => {
    const address = buildGeocodableAddress({ street: "Rua Teste", number: "100", city: "São Paulo" });
    expect(address).toBe("Rua Teste, 100, São Paulo, Brasil");
  });
});
