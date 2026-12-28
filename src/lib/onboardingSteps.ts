/**
 * Quais passos o guia inicial mostra. O de entrega (taxa e raio) só existe para quem entrega: depois de respondida
 * (ou pulada) a pergunta sobre o atendimento, a loja sem entrega segue direto para os horários.
 */
export const ONBOARDING_STEPS: readonly number[] = [1, 2, 3, 4, 5, 6, 7];
export const DELIVERY_STEP = 4;

export function visibleOnboardingSteps(
  restaurant: { service_delivery: boolean } | null,
  progress: { current_step: number; completed_steps: number[] } | null
): number[] {
  const answered = Boolean(progress && (progress.completed_steps.includes(3) || progress.current_step > DELIVERY_STEP));
  return ONBOARDING_STEPS.filter((step) => step !== DELIVERY_STEP || !answered || Boolean(restaurant?.service_delivery));
}

/** Próximo passo depois de `step`, pulando o de entrega quando a loja não entrega. */
export function nextOnboardingStep(step: number, serviceDelivery: boolean): number {
  const next = Math.min(step + 1, 7);
  return next === DELIVERY_STEP && !serviceDelivery ? next + 1 : next;
}
