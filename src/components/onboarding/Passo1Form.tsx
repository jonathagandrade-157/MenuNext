"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { checkSlugAvailability, savePasso1Action } from "@/lib/actions/onboarding";
import { maskDocument } from "@/lib/document";
import { slugPreview, slugWhileTyping } from "@/lib/slugInput";
import { initialStepState } from "@/lib/form-state";
import { FieldLabel, inputClass, ErrorMessage } from "@/components/onboarding/OnboardingShell";
import { SubmitButton } from "@/components/onboarding/SubmitButton";

export function Passo1Form({ suggestedName = "", askDocument = false }: { suggestedName?: string; askDocument?: boolean }) {
  // controlado: o React limpa o formulário depois de cada envio, e o nome não pode sumir quando o campo aparece
  const [name, setName] = useState(suggestedName);
  const [document, setDocument] = useState("");
  const [state, formAction] = useActionState(savePasso1Action, initialStepState);
  const [slug, setSlug] = useState(() => slugPreview(suggestedName));
  const [slugStatus, setSlugStatus] = useState<"idle" | "checking" | "available" | "taken">(() =>
    slugPreview(suggestedName).length >= 3 ? "checking" : "idle"
  );
  // o endereço acompanha o nome até a pessoa editar o endereço à mão
  const [slugEdited, setSlugEdited] = useState(false);
  const [, startTransition] = useTransition();
  // pedido pelo servidor uma vez, o campo fica: um erro seguinte não pode escondê-lo
  const [asked, setAsked] = useState(false);
  if (state.askDocument && !asked) setAsked(true);

  function handleSlugChange(value: string, typing = false) {
    const normalized = slugPreview(value);
    setSlug(typing ? slugWhileTyping(value) : normalized);
    setSlugStatus(normalized.length < 3 ? "idle" : "checking");

    startTransition(async () => {
      if (normalized.length < 3) return;
      const result = await checkSlugAvailability(normalized);
      setSlugStatus(result.available ? "available" : "taken");
    });
  }

  // Se o slug já veio pré-preenchido (nome da loja informado no cadastro),
  // confere a disponibilidade dele assim que o formulário monta.
  useEffect(() => {
    if (slug.length < 3) return;
    startTransition(async () => {
      const result = await checkSlugAvailability(slug);
      setSlugStatus(result.available ? "available" : "taken");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <form action={formAction} className="space-y-5">
      {(askDocument || asked) && (
        <div>
          <FieldLabel htmlFor="document">CPF ou CNPJ *</FieldLabel>
          <input
            id="document"
            name="document"
            type="text"
            inputMode="numeric"
            required
            value={document}
            onChange={(e) => setDocument(maskDocument(e.target.value))}
            placeholder="000.000.000-00"
            className={inputClass}
          />
          <p className="mt-1.5 text-body-sm text-text-muted">
            Cada CPF ou CNPJ tem direito a um único período de teste grátis no MenuNext.
          </p>
        </div>
      )}

      <div>
        <FieldLabel htmlFor="name">Nome do restaurante *</FieldLabel>
        <input
          id="name"
          name="name"
          type="text"
          required
          value={name}
          placeholder="Ex.: Next Burger Artesanal"
          className={inputClass}
          onChange={(e) => {
            setName(e.target.value);
            if (!slugEdited) handleSlugChange(e.target.value);
          }}
        />
      </div>

      <div>
        <FieldLabel htmlFor="slug">Endereço da sua loja online *</FieldLabel>
        <div className="flex items-center rounded-lg border border-border bg-surface-card focus-within:border-primary focus-within:ring-[3px] focus-within:ring-primary/15">
          <span className="pl-3 text-body-md text-text-muted">/loja/</span>
          <input
            id="slug"
            name="slug"
            type="text"
            required
            minLength={3}
            value={slug}
            onChange={(e) => {
              setSlugEdited(true);
              handleSlugChange(e.target.value, true);
            }}
            onBlur={() => setSlug(slugPreview(slug))}
            placeholder="seurestaurante"
            className="h-11 flex-1 rounded-r-lg bg-transparent px-1 text-body-md text-graphite placeholder:text-slate-400 focus:outline-none"
          />
        </div>
        {slugStatus === "checking" && <p className="mt-1.5 text-body-sm text-text-muted">Verificando disponibilidade...</p>}
        {slugStatus === "available" && (
          <p className="mt-1.5 text-body-sm font-semibold text-emerald">✓ Endereço disponível para uso imediato!</p>
        )}
        {slugStatus === "taken" && <p className="mt-1.5 text-body-sm font-semibold text-red">Esse endereço já está em uso.</p>}
        {slugStatus === "idle" && (
          <p className="mt-1.5 text-body-sm text-text-muted">
            Use apenas letras minúsculas, números e hífens.
          </p>
        )}
      </div>

      <ErrorMessage message={state.status === "error" ? state.message : undefined} />

      <SubmitButton label="Salvar e continuar" />
    </form>
  );
}
