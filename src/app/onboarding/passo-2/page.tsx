import { visibleOnboardingSteps } from "@/lib/onboardingSteps";
import { requireOnboardingStep } from "@/lib/tenant";
import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { Passo2Form } from "@/components/onboarding/Passo2Form";

export default async function Passo2Page() {
  const { restaurant, progress } = await requireOnboardingStep(2);

  return (
    <OnboardingShell step={2} steps={visibleOnboardingSteps(restaurant, progress)} title="Onde fica o seu restaurante?" description="É o endereço que o cliente vê para retirar o pedido, e o ponto de partida da entrega.">
      <Passo2Form restaurant={restaurant!} />
    </OnboardingShell>
  );
}
