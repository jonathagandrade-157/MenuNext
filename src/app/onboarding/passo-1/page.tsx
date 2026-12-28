import { visibleOnboardingSteps } from "@/lib/onboardingSteps";
import { requireOnboardingStep } from "@/lib/tenant";
import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { Passo1Form } from "@/components/onboarding/Passo1Form";

export default async function Passo1Page(props: PageProps<"/onboarding/passo-1">) {
  const { supabase, restaurant, progress } = await requireOnboardingStep(1);

  const searchParams = await props.searchParams;
  const showWelcome = searchParams.welcome === "1";

  // Nome da loja informado no cadastro (metadata do auth.users) — só usado
  // para pré-preencher o campo aqui; o restaurante em si só é criado ao
  // enviar este formulário.
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const suggestedName = typeof user?.user_metadata?.store_name === "string" ? user.user_metadata.store_name : "";

  // Quem entrou por convite não tem CPF/CNPJ: a própria loja só ganha o teste grátis com ele (JON-31).
  const { data: profile } = await supabase.from("profiles").select("document, is_master").eq("user_id", user?.id ?? "").maybeSingle();
  const askDocument = profile !== null && !profile.document && !profile.is_master;

  return (
    <OnboardingShell
      step={1} steps={visibleOnboardingSteps(restaurant, progress)}
      title="Vamos configurar seu restaurante"
      description="Leva poucos minutos. Você poderá alterar qualquer dado depois no painel."
      successMessage={showWelcome ? "Conta criada! Vamos configurar sua loja." : undefined}
    >
      <Passo1Form suggestedName={suggestedName} askDocument={askDocument} />
    </OnboardingShell>
  );
}
