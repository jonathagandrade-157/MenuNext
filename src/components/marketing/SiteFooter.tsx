import Link from "next/link";

/** Só links que levam a algum lugar. Página nova entra aqui quando existir. */
const FOOTER_LINKS = [
  { label: "Entrar no painel", href: "/painel" },
  { label: "Dúvidas", href: "/#faq" },
  { label: "Termos de Uso", href: "/termos" },
  { label: "Privacidade e LGPD", href: "/privacidade" },
  { label: "Segurança da Informação", href: "/privacidade#seguranca" },
];

export function SiteFooter() {
  return (
    <footer className="bg-graphite text-white">
      <div className="mx-auto flex max-w-6xl flex-col gap-8 px-5 py-12 sm:px-6 md:flex-row md:items-start md:justify-between">
        <div className="max-w-xs">
          <p className="text-lg font-extrabold">MenuNext</p>
          <p className="mt-2 text-sm text-white/75">Loja online e painel de pedidos para restaurantes que vendem direto.</p>
        </div>
        <ul className="grid gap-x-10 sm:grid-cols-2">
          {FOOTER_LINKS.map((link) => (
            <li key={link.href}>
              <Link
                href={link.href}
                className="inline-flex min-h-11 items-center text-sm text-white/85 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-white"
              >
                {link.label}
              </Link>
            </li>
          ))}
        </ul>
      </div>
      <p className="mx-auto max-w-6xl px-5 pb-10 text-xs text-white/75 sm:px-6">
        © {new Date().getFullYear()} MenuNext Tecnologia para Gastronomia Ltda. Todos os direitos reservados.
      </p>
    </footer>
  );
}
