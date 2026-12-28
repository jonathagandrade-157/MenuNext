import { redirect } from "next/navigation";
import { visibleOnboardingSteps } from "@/lib/onboardingSteps";
import { requireOnboardingStep } from "@/lib/tenant";
import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { Passo4Form } from "@/components/onboarding/Passo4Form";

export default async function Passo4Page() {
  const { restaurant, progress } = await requireOnboardingStep(4);
  // sem entrega não há o que configurar aqui (endereço digitado ou histórico do navegador)
  if (!restaurant!.service_delivery) redirect("/onboarding/passo-5");

  return (
    <OnboardingShell step={4} steps={visibleOnboardingSteps(restaurant, progress)} title="Configure o delivery" description="Defina a taxa e o raio de entrega do seu restaurante.">
      <Passo4Form restaurant={restaurant!} />
    </OnboardingShell>
  );
}
