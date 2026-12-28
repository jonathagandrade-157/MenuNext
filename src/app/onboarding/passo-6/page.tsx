import { visibleOnboardingSteps } from "@/lib/onboardingSteps";
import { requireOnboardingStep } from "@/lib/tenant";
import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { Passo6Form } from "@/components/onboarding/Passo6Form";

export default async function Passo6Page() {
  const { restaurant, progress } = await requireOnboardingStep(6);

  return (
    <OnboardingShell step={6} steps={visibleOnboardingSteps(restaurant, progress)} title="Formas de pagamento" description="Selecione como seus clientes podem pagar o pedido.">
      <Passo6Form restaurant={restaurant!} />
    </OnboardingShell>
  );
}
