import { describe, expect, it } from "vitest";
import { visibleOnboardingSteps } from "./onboardingSteps";

const all = [1, 2, 3, 4, 5, 6, 7];
const noDelivery = [1, 2, 3, 5, 6, 7];
const progress = (current_step: number, completed_steps: number[] = []) => ({ current_step, completed_steps });

describe("visibleOnboardingSteps", () => {
  it("antes de responder como atende, mostra os sete passos", () => {
    expect(visibleOnboardingSteps({ service_delivery: false }, progress(3))).toEqual(all);
    expect(visibleOnboardingSteps(null, null)).toEqual(all);
  });

  it("só retirada: sem o passo de entrega, também ao voltar", () => {
    expect(visibleOnboardingSteps({ service_delivery: false }, progress(5, [3]))).toEqual(noDelivery);
    expect(visibleOnboardingSteps({ service_delivery: false }, progress(3, [3]))).toEqual(noDelivery);
  });

  it("pulou a pergunta: não há entrega a configurar", () => {
    expect(visibleOnboardingSteps({ service_delivery: false }, progress(5))).toEqual(noDelivery);
  });

  it("com entrega, o passo aparece", () => {
    expect(visibleOnboardingSteps({ service_delivery: true }, progress(5, [3]))).toEqual(all);
  });
});
