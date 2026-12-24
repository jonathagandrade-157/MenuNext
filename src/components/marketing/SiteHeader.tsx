import Link from "next/link";
import { LinkButton } from "@/components/ui/Button";

const NAV_LINKS = [
  { label: "Como funciona", href: "#como-funciona" },
  { label: "Recursos", href: "#recursos" },
  { label: "Teste grátis", href: "#planos" },
  { label: "Dúvidas", href: "#faq" },
];

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-border bg-surface-card">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-6">
        <Link href="/" className="inline-flex min-h-11 items-center text-lg font-extrabold text-graphite">
          Menu<span className="text-primary">Next</span>
        </Link>
        <nav aria-label="Seções da página" className="hidden items-center gap-6 md:flex">
          {NAV_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="inline-flex min-h-11 items-center text-sm font-semibold text-text-muted hover:text-graphite"
            >
              {link.label}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-2 sm:gap-4">
          <Link
            href="/painel"
            className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-graphite hover:text-primary"
          >
            Entrar
          </Link>
          <LinkButton href="/cadastro" className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-graphite">Criar loja</LinkButton>
        </div>
      </div>
    </header>
  );
}
