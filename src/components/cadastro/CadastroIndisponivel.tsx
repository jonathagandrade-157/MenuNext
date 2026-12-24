import { Button, LinkButton } from "@/components/ui/Button";

/**
 * Aviso no lugar do formulário quando o serviço de contas está fora do ar. "Tentar de novo" é um formulário GET
 * comum: recarrega a página no servidor, preserva o destino e funciona sem JavaScript.
 */
export function CadastroIndisponivel({
  mode,
  next,
  email,
}: {
  mode: "signup" | "login";
  next?: string;
  email?: string;
}) {
  const signup = mode === "signup";
  return (
    <div className="space-y-5 text-center">
      <h1 className="text-headline-lg font-extrabold text-graphite">
        {signup ? "Cadastro temporariamente indisponível" : "Acesso temporariamente indisponível"}
      </h1>
      <p className="text-body-md text-text-muted">
        {signup
          ? "No momento não conseguimos criar novas lojas. Volte mais tarde para começar."
          : "No momento não conseguimos abrir o painel. Não é um problema com a sua senha. Tente entrar mais tarde."}
      </p>
      <form action="/cadastro" method="get">
        {!signup && <input type="hidden" name="mode" value="login" />}
        {next && <input type="hidden" name="next" value={next} />}
        {email && <input type="hidden" name="email" value={email} />}
        <Button type="submit" size="lg" className="w-full">
          Tentar de novo
        </Button>
      </form>
      <LinkButton href="/" size="lg" variant="secondary" className="w-full">
        Voltar para o início
      </LinkButton>
    </div>
  );
}
