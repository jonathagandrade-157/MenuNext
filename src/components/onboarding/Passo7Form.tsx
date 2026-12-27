"use client";

import { useActionState, useEffect, useState } from "react";
import Link from "next/link";
import { savePasso7Action, skipOnboardingStepAction } from "@/lib/actions/onboarding";
import { withSmallImages } from "@/lib/storage/shrinkImage";
import { initialStepState } from "@/lib/form-state";
import { FieldLabel, inputClass, ErrorMessage, StepNavigation } from "@/components/onboarding/OnboardingShell";
import type { Category } from "@/lib/tenant";

const saveWithSmallImage = withSmallImages(savePasso7Action, "image", (message) => ({ status: "error" as const, message }));
const skipStep7 = skipOnboardingStepAction.bind(null, 7);

export function Passo7Form({ categories }: { categories: Category[] }) {
  const [state, formAction] = useActionState(saveWithSmallImage, initialStepState);
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  function handleImageChange(e: React.ChangeEvent<HTMLInputElement>) {
    if (preview) URL.revokeObjectURL(preview);
    const file = e.target.files?.[0];
    setPreview(file ? URL.createObjectURL(file) : null);
  }

  return (
    <form action={formAction} className="space-y-5">
      <p className="rounded-lg border border-border bg-surface-card px-4 py-3 text-body-md text-graphite">
        Já tem o cardápio numa planilha?{" "}
        <Link href="/painel/produtos/importar" className="font-semibold text-primary underline">
          Importe tudo de uma vez
        </Link>
        .
      </p>
      <div>
        <FieldLabel htmlFor="image">Foto do produto (opcional)</FieldLabel>
        <input
          type="file"
          id="image"
          name="image"
          accept="image/jpeg,image/png,image/webp"
          onChange={handleImageChange}
          className="block w-full text-body-md text-text-muted file:mr-3 file:rounded-lg file:border-0 file:bg-primary/10 file:px-4 file:py-2 file:text-body-md file:font-semibold file:text-primary hover:file:bg-primary/20"
        />
        {preview && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt="Prévia do produto" className="mt-3 h-20 w-20 rounded-lg border border-border object-cover" />
        )}
        <p className="mt-1.5 text-body-sm text-text-muted">
          Você pode adicionar até 5 fotos depois, no painel.
        </p>
      </div>

      <div>
        <FieldLabel htmlFor="name">Nome do produto *</FieldLabel>
        <input id="name" name="name" type="text" required maxLength={120} placeholder="Ex.: X-Bacon Artesanal" className={inputClass} />
      </div>

      <div>
        <FieldLabel htmlFor="description">Descrição</FieldLabel>
        <textarea
          id="description"
          name="description"
          rows={3}
          maxLength={500}
          placeholder="Pão brioche, blend 180g, cheddar duplo, bacon crocante."
          className="w-full rounded-lg border border-border bg-surface-card px-3 py-2 text-body-md text-graphite placeholder:text-slate-400 focus:border-primary focus:outline-none focus:ring-[3px] focus:ring-primary/15"
        />
      </div>

      <div>
        <FieldLabel htmlFor="price">Preço (R$) *</FieldLabel>
        <input id="price" name="price" type="text" inputMode="decimal" required placeholder="28,90" className={inputClass} />
      </div>

      {categories.length > 0 ? (
        <div>
          <FieldLabel htmlFor="categoryId">Categoria *</FieldLabel>
          <select id="categoryId" name="categoryId" required defaultValue="" className={inputClass}>
            <option value="" disabled>
              Selecione uma categoria
            </option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <div>
          <FieldLabel htmlFor="newCategoryName">Nome da categoria *</FieldLabel>
          <input
            id="newCategoryName"
            name="newCategoryName"
            type="text"
            maxLength={60}
            defaultValue="Cardápio"
            placeholder="Ex.: Hambúrgueres"
            className={inputClass}
          />
          <p className="mt-1.5 text-body-sm text-text-muted">
            Você ainda não tem categorias: vamos criar a primeira com este nome. Dá para organizar melhor depois, no painel.
          </p>
        </div>
      )}

      <ErrorMessage message={state.status === "error" ? state.message : undefined} />

      <StepNavigation backHref="/onboarding/passo-6" skipAction={skipStep7} submitLabel="Cadastrar produto" />
    </form>
  );
}
