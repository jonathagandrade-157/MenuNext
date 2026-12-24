import Link from "next/link";
import { requireOwnerPage } from "@/lib/tenant";
import { ImportarCardapio } from "@/components/painel/produtos/ImportarCardapio";

export default async function ImportarCardapioPage() {
  const { restaurant } = await requireOwnerPage();

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-6 py-8">
      <nav className="flex items-center gap-2 text-body-sm font-medium text-text-muted">
        <Link href="/painel/produtos" className="hover:text-graphite">
          Produtos
        </Link>
        <span>/</span>
        <span className="font-bold text-graphite">Importar planilha</span>
      </nav>

      <div>
        <h1 className="text-headline-lg text-graphite">Importar cardápio por planilha</h1>
        <p className="mt-0.5 text-body-md text-text-muted">
          Envie um arquivo CSV, confira a prévia e só então grave. O que já existe na loja fica como está.
        </p>
      </div>

      <ImportarCardapio finishOnboarding={!restaurant.onboarding_completed && restaurant.onboarding_step >= 7} />
    </div>
  );
}
