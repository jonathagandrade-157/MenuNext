import { ONBOARDING_STEPS } from "@/lib/onboardingSteps";
import Link from "next/link";
import { SubmitButton } from "@/components/onboarding/SubmitButton";

const STEP_LABELS = [
  "Restaurante",
  "Endereço",
  "Atendimento",
  "Delivery",
  "Horários",
  "Pagamentos",
  "1º Produto",
] as const;

export function OnboardingShell({
  step,
  title,
  description,
  successMessage,
  steps = ONBOARDING_STEPS,
  children,
}: {
  step: number;
  title: string;
  description: string;
  successMessage?: string;
  /** Passos que esta loja percorre (sem o de entrega para quem não entrega). */
  steps?: readonly number[];
  children: React.ReactNode;
}) {
  const position = steps.indexOf(step) + 1;
  const total = steps.length;
  const percent = Math.round((position / total) * 100);

  return (
    <div className="min-h-screen bg-surface">
      <header className="border-b border-border bg-surface-card">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="text-body-lg font-extrabold text-graphite">
            Menu<span className="text-primary">Next</span>
          </Link>
          <div className="flex items-center gap-4">
            <span className="text-body-sm font-semibold text-text-muted">Etapa {position} de {total}</span>
            {/* O onboarding nunca é uma barreira: o lojista pode entrar no
                painel a qualquer momento e completar a configuração depois,
                pelo checklist. */}
            <Link href="/painel" className="text-body-sm font-semibold text-primary hover:underline">
              Ir para o painel
            </Link>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-10">
        {successMessage && <SuccessMessage message={successMessage} />}

        <div className="mb-8">
          <div className="mb-2 flex items-baseline justify-between gap-3 text-body-sm font-semibold text-text-muted">
            <span>
              Etapa {position}: <span className="text-graphite">{STEP_LABELS[step - 1]}</span>
            </span>
            <span>{percent}% concluído</span>
          </div>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={position}
            aria-label={`Etapa ${position} de ${total}`}
            className={`grid gap-1.5 ${total === 7 ? "grid-cols-7" : "grid-cols-6"}`}
          >
            {steps.map((number) => (
              <span
                key={number}
                className={`h-2 rounded-full transition-colors ${number < step ? "bg-emerald" : number === step ? "bg-primary" : "bg-surface-subdued"}`}
              />
            ))}
          </div>
          <ol className="mt-4 hidden flex-wrap gap-x-4 gap-y-2 text-body-sm font-semibold text-text-muted sm:flex">
            {steps.map((stepNumber, i) => {
              const label = STEP_LABELS[stepNumber - 1];
              const isActive = stepNumber === step;
              const isDone = stepNumber < step;
              return (
                <li
                  key={label}
                  aria-current={isActive ? "step" : undefined}
                  className={`flex items-center gap-1.5 ${isActive ? "text-primary" : isDone ? "text-emerald" : ""}`}
                >
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] ${
                      isActive ? "bg-primary text-white" : isDone ? "bg-emerald text-white" : "bg-surface-subdued"
                    }`}
                  >
                    {isDone ? "✓" : i + 1}
                  </span>
                  {label}
                </li>
              );
            })}
          </ol>
        </div>

        <div className="rounded-2xl border border-border bg-surface-card p-5 shadow-[var(--shadow-card)] sm:p-8">
          <h1 className="text-headline-md font-extrabold text-graphite">{title}</h1>
          <p className="mt-1 text-body-md text-text-muted">{description}</p>
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </div>
  );
}

/** `htmlFor` é o `id` do campo: sem a ligação, o leitor de tela não anuncia o nome e tocar no texto não foca. */
export function FieldLabel({ htmlFor, children }: { htmlFor: string; children: React.ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-label-lg text-graphite">
      {children}
    </label>
  );
}

export const inputClass =
  "h-11 w-full rounded-lg border border-border bg-surface-card px-3 text-body-md text-graphite placeholder:text-slate-400 focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15";

export function ErrorMessage({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <div className="rounded-lg border border-red/20 bg-red/10 px-3 py-2 text-body-md font-medium text-red">
      {message}
    </div>
  );
}

export function SuccessMessage({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <div className="mb-6 rounded-lg border border-emerald/20 bg-emerald/10 px-4 py-3 text-body-md font-medium text-emerald">
      {message}
    </div>
  );
}

/**
 * Rodapé padrão de navegação de um passo do onboarding — Voltar (link puro,
 * nenhum dado é perdido) + Pular por enquanto (mesmo <form>, via
 * `formAction`/`formNoValidate` — não valida os campos exigidos do passo,
 * já que pular nunca deveria exigir preenchê-los) + o submit normal do
 * passo. Reaproveitado por todos os Passos 2-7 para nunca ter uma lógica
 * de "pular" diferente por tela.
 */
export function StepNavigation({
  backHref,
  skipAction,
  submitLabel,
}: {
  backHref: string;
  skipAction: (formData: FormData) => void | Promise<void>;
  submitLabel: string;
}) {
  return (
    <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-center gap-4">
        <Link href={backHref} className="text-label-lg text-text-muted hover:text-graphite">
          ← Voltar
        </Link>
        <button
          type="submit"
          formAction={skipAction}
          formNoValidate
          className="text-label-lg text-text-muted hover:text-graphite"
        >
          Pular por enquanto
        </button>
      </div>
      <SubmitButton label={submitLabel} />
    </div>
  );
}

/**
 * Cartão de escolha (checkbox) dos passos 3 e 6: ícone + título + descrição, com o estado marcado
 * visível por borda e fundo. O checkbox continua sendo um <input> normal dentro do <label>
 * (mesmos `name`/`defaultChecked`/`checked` de antes), então o envio do formulário não muda.
 */
export function ChoiceCard({
  icon,
  title,
  description,
  children,
  ...checkbox
}: {
  icon: React.ReactNode;
  title: string;
  description?: string;
  children?: React.ReactNode;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "className" | "title">) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border p-4 transition-colors hover:bg-surface-subdued/50 has-[:checked]:border-primary has-[:checked]:bg-primary/5">
      {/* o checkbox é o PRIMEIRO controle do <label> (clicar no cartão o marca, mesmo com um campo de texto dentro); order-last o põe à direita */}
      <input type="checkbox" className="order-last mt-1 h-5 w-5 shrink-0 accent-primary" {...checkbox} />
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-label-lg text-graphite">{title}</span>
        {description && <span className="block text-body-md text-text-muted">{description}</span>}
        {children}
      </span>
    </label>
  );
}
