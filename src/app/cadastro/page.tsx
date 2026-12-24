import { redirect } from "next/navigation";
import Link from "next/link";
import { CadastroForm } from "@/components/cadastro/CadastroForm";
import { CadastroIndisponivel } from "@/components/cadastro/CadastroIndisponivel";
import { CheckCircleIcon } from "@/components/ui/icons";
import { isAuthServiceDown } from "@/lib/authHealth";
import { getAuthedUser, resolvePostAuthPath } from "@/lib/tenant";
import { safeNextPath } from "@/lib/safeRedirect";

const BENEFITS = [
  "Pix direto no seu banco, sem taxa por pedido",
  "Delivery próprio, com área de entrega configurável",
  "30 dias grátis para testar, sem cartão de crédito",
];

export default async function CadastroPage(props: PageProps<"/cadastro">) {
  const searchParams = await props.searchParams;
  const mode = searchParams.mode === "login" ? "login" : "signup";
  // Só um destino conhecido e interno (convite ou página do painel) vira "next"; qualquer outra coisa é descartada.
  const next = safeNextPath(searchParams.next, { allowPanel: true }) ?? undefined;
  const defaultEmail = typeof searchParams.email === "string" ? searchParams.email : undefined;
  // Convite (JON-27): link "Criar conta"/"Entrar" a partir de /convite/[token]
  // carrega ?next=/convite/token — se a pessoa já tem sessão (ex.: abriu o
  // link de convite logada em outra aba), pula direto para lá em vez do
  // destino padrão pós-login.
  const { supabase, user } = await getAuthedUser();
  if (user) {
    redirect(next ?? (await resolvePostAuthPath(supabase)));
  }
  const unavailable = await isAuthServiceDown();

  return (
    <div className="min-h-screen bg-surface md:grid md:grid-cols-2">
      <div className="hidden flex-col justify-between bg-graphite p-12 text-white md:flex">
        <Link href="/" className="text-headline-sm font-extrabold">
          Menu<span className="text-primary">Next</span>
        </Link>
        <div className="space-y-6">
          <p className="text-body-sm font-bold uppercase tracking-widest text-primary">Etapa 02 &bull; Cadastro Imediato</p>
          <h1 className="text-3xl font-extrabold leading-tight">
            Em poucos minutos seu restaurante estará vendendo online.
          </h1>
          <p className="text-white/70">
            Diga adeus às comissões abusivas. Crie seu cardápio próprio, configure delivery por bairros e receba
            pedidos direto no seu painel em tempo real.
          </p>
          <ul className="space-y-3">
            {BENEFITS.map((benefit) => (
              <li key={benefit} className="flex items-center gap-2 text-body-md text-white/80">
                <CheckCircleIcon className="h-4 w-4 shrink-0 text-emerald" />
                {benefit}
              </li>
            ))}
          </ul>
        </div>
        <p className="text-body-sm text-white/40">© 2026 MenuNext Tecnologia para Gastronomia Ltda.</p>
      </div>

      <div className="flex items-center justify-center p-6 md:p-12">
        <div className="w-full max-w-md rounded-2xl border border-border bg-surface-card p-8 shadow-[var(--shadow-modal)]">
          {unavailable ? (
            <CadastroIndisponivel mode={mode} next={next} email={defaultEmail} />
          ) : (
            <CadastroForm mode={mode} next={next} defaultEmail={defaultEmail} />
          )}
        </div>
      </div>
    </div>
  );
}
