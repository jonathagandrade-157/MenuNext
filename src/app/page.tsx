import type { Metadata } from "next";
import { Comanda, PEDIDO_EXEMPLO } from "@/components/marketing/PedidoExemplo";
import { SiteFooter } from "@/components/marketing/SiteFooter";
import { SiteHeader } from "@/components/marketing/SiteHeader";
import { LinkButton } from "@/components/ui/Button";
import { CheckCircleIcon, ChevronDownIcon } from "@/components/ui/icons";
import { getRequestOrigin } from "@/lib/site-url";

const SHARE_TITLE = "MenuNext — Seu restaurante. Sua loja. Seus pedidos.";
const SHARE_DESCRIPTION = "Loja online do seu restaurante, com pedidos direto no seu painel e sem comissão por venda.";

/** Prévia do link (WhatsApp, Instagram) só da página inicial: no layout raiz ela vazaria para as lojas sem foto. */
export async function generateMetadata(): Promise<Metadata> {
  const origin = await getRequestOrigin();
  const image = { url: `${origin}/compartilhar.png`, width: 1200, height: 630, alt: "MenuNext: seu restaurante, sua loja, seus pedidos." };
  return {
    alternates: { canonical: `${origin}/` },
    openGraph: {
      type: "website",
      locale: "pt_BR",
      siteName: "MenuNext",
      url: `${origin}/`,
      title: SHARE_TITLE,
      description: SHARE_DESCRIPTION,
      images: [image],
    },
    twitter: { card: "summary_large_image", title: SHARE_TITLE, description: SHARE_DESCRIPTION, images: [image] },
  };
}

/** Só o que o produto entrega hoje, na ordem em que o lojista usa. */
const RECURSOS = [
  {
    title: "Vender",
    items: [
      "Cardápio com fotos, categorias, adicionais e combos",
      "Cupons de desconto e promoções automáticas",
      "Logotipo, capa e cor da sua marca",
    ],
  },
  {
    title: "Receber",
    items: [
      "Pix direto na sua chave: o cliente copia o código e paga para você",
      "Dinheiro ou cartão na entrega",
      "Você confere o recebimento no seu banco",
    ],
  },
  {
    title: "Entregar",
    items: [
      "Taxa fixa, por distância ou por bairro",
      "Pedido mínimo e prazo de entrega",
      "Horários por turno e botão para pausar a loja",
    ],
  },
  {
    title: "Organizar",
    items: [
      "Pedidos em colunas, com aviso sonoro e comanda para imprimir",
      "Nome, telefone e histórico de quem comprou",
      "Acessos diferentes para dono e atendentes",
    ],
  },
];

const FAQ_ITEMS = [
  {
    question: "Preciso instalar algum aplicativo?",
    answer:
      "Não. O MenuNext abre no navegador do celular, do tablet ou do computador, para você, sua equipe e seus clientes.",
  },
  {
    question: "Meu cliente precisa criar conta ou senha?",
    answer: "Não. Ele abre o link, escolhe os itens, informa nome, telefone e endereço e envia o pedido.",
  },
  {
    question: "Existe comissão por pedido?",
    answer:
      "Não. O MenuNext cobra uma assinatura mensal fixa, e o valor não muda com a quantidade de pedidos.",
  },
  {
    question: "Quanto custa depois do teste?",
    answer: "Os valores dos planos aparecem no painel antes de você contratar.",
  },
  {
    question: "Posso receber pedidos para entrega e para retirada no local?",
    answer:
      "Sim. Na loja online, o cliente escolhe entre entrega e retirada no local, conforme o que você deixar ligado. Na entrega, a taxa pode ser fixa, por distância ou por bairro; na retirada não há taxa. As vendas feitas no balcão você registra no caixa do painel.",
  },
  {
    question: "Como funciona o pagamento por Pix?",
    answer:
      "Você cadastra sua própria chave Pix no painel. O cliente recebe o código Copia e Cola e o valor cai direto na sua conta. O MenuNext não intermedeia o pagamento nem confirma o recebimento automaticamente: você confere no seu banco.",
  },
  {
    question: "Como funciona o teste grátis?",
    answer: "São 30 dias de acesso, sem pedir cartão de crédito no cadastro.",
  },
];

const container = "mx-auto max-w-6xl px-5 sm:px-6";
const h2 = "text-3xl font-extrabold leading-tight tracking-tight text-graphite md:text-4xl";

/** O mesmo pedido visto por quem compra e por quem vende. */
function Etapa({ title, text, children }: { title: string; text: string; children: React.ReactNode }) {
  return (
    <li className="flex flex-col border-t-2 border-graphite pt-5">
      <h3 className="text-xl font-bold text-graphite">{title}</h3>
      <p className="mt-2 text-base text-text-muted">{text}</p>
      <div className="mt-5 text-sm text-graphite">{children}</div>
    </li>
  );
}

export default function FanpagePage() {
  const pedido = PEDIDO_EXEMPLO;
  return (
    <>
      <SiteHeader />
      <main>
        <section className="bg-primary text-white">
          <div className={`${container} grid gap-12 py-12 md:grid-cols-[1.15fr_1fr] md:items-center md:py-20`}>
            <div>
              <h1 className="text-4xl font-extrabold leading-[1.08] tracking-tight sm:text-5xl lg:text-6xl">
                O pedido sai do celular do cliente e chega na sua cozinha.
              </h1>
              <p className="mt-5 max-w-lg text-lg text-white/90">
                Uma loja online com a sua marca, os pedidos no seu painel e 0% de comissão por venda.
              </p>
              <LinkButton
                href="/cadastro"
                size="lg"
                variant="secondary"
                className="mt-8 w-full border-transparent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:w-auto"
              >
                Criar minha loja grátis
              </LinkButton>
              <p className="mt-4 text-base text-white/90">30 dias grátis. Sem cartão de crédito.</p>
            </div>
            <Comanda className="w-full max-w-sm md:justify-self-end" />
          </div>
        </section>

        <section id="como-funciona" className={`${container} scroll-mt-16 py-16 md:py-24`}>
          <h2 className={`${h2} max-w-2xl`}>Um pedido, do link à entrega</h2>
          <ol className="mt-10 grid gap-10 md:grid-cols-3 md:gap-8">
            <Etapa
              title="O cliente pede pelo seu link"
              text="Você divulga no Instagram e no WhatsApp. Ele escolhe e envia, sem baixar aplicativo."
            >
              <ul className="space-y-2">
                {pedido.itens.map((item) => (
                  <li key={item.nome} className="flex justify-between gap-4 rounded-xl bg-surface-card px-4 py-3">
                    <span>
                      {item.quantidade}x {item.nome}
                    </span>
                    <span className="font-bold tabular-nums">{item.valor}</span>
                  </li>
                ))}
              </ul>
            </Etapa>
            <Etapa
              title="Seu painel toca"
              text="O pedido aparece na coluna Novos com itens, endereço e forma de pagamento."
            >
              <div className="rounded-xl bg-surface-card px-4 py-3">
                <p className="flex justify-between font-bold">
                  <span>Pedido #{pedido.numero}</span>
                  <span className="tabular-nums">{pedido.total}</span>
                </p>
                <p className="mt-1 text-text-muted">3 itens, entrega, Pix</p>
                <p className="mt-3 font-semibold text-primary">Imprimir comanda</p>
              </div>
            </Etapa>
            <Etapa
              title="O cliente acompanha"
              text="Conforme você avança o pedido no painel, ele vê a situação na página do pedido."
            >
              <ul className="space-y-3 rounded-xl bg-surface-card px-4 py-3">
                <li className="flex items-center gap-2">
                  <CheckCircleIcon className="h-5 w-5 shrink-0 text-emerald" /> Pedido #{pedido.numero} recebido
                </li>
                <li className="flex items-center gap-2 font-bold">
                  <span aria-hidden className="mx-1 h-3 w-3 shrink-0 rounded-full bg-primary" /> Em preparo
                </li>
              </ul>
            </Etapa>
          </ol>
        </section>

        <section className="bg-graphite text-white">
          <div className={`${container} grid gap-10 py-16 md:grid-cols-2 md:items-center md:py-20`}>
            <div>
              <h2 className="text-3xl font-extrabold leading-tight tracking-tight md:text-4xl">
                Faça a conta da comissão
              </h2>
              <p className="mt-4 max-w-md text-lg text-white/85">
                Se um aplicativo cobra 20% por venda, um pedido de R$&nbsp;60 deixa R$&nbsp;12 com ele. No MenuNext você paga uma
                assinatura fixa por mês e nada por pedido.
              </p>
              <p className="mt-4 max-w-md text-sm text-white/75">
                Exemplo de cálculo. A porcentagem varia em cada aplicativo e contrato.
              </p>
            </div>
            <dl className="text-lg">
              <div className="flex items-baseline justify-between gap-4 border-b border-white/25 py-4">
                <dt>Pedido de R$ 60 com comissão de 20%</dt>
                <dd className="shrink-0 text-2xl font-bold tabular-nums">− R$ 12</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 py-4">
                <dt>O mesmo pedido na sua loja MenuNext</dt>
                <dd className="shrink-0 text-4xl font-extrabold tabular-nums">R$ 0</dd>
              </div>
            </dl>
          </div>
        </section>

        <section id="recursos" className={`${container} scroll-mt-16 py-16 md:py-24`}>
          <h2 className={h2}>O que vem na sua loja</h2>
          <div className="mt-8 divide-y divide-border border-y border-border">
            {RECURSOS.map((grupo) => (
              <div key={grupo.title} className="grid gap-3 py-6 md:grid-cols-[14rem_1fr] md:gap-8">
                <h3 className="text-xl font-bold text-graphite">{grupo.title}</h3>
                <ul className="grid gap-x-8 gap-y-2 text-base text-text-muted lg:grid-cols-3">
                  {grupo.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        <section id="planos" className="scroll-mt-16 bg-surface-subdued">
          <div className={`${container} flex flex-col gap-8 py-14 md:flex-row md:items-center md:justify-between md:py-16`}>
            <div className="max-w-xl">
              <h2 className={h2}>Teste por 30 dias com o seu cardápio</h2>
              <p className="mt-4 text-lg text-text-muted">
                Sem cartão no cadastro. Os valores dos planos aparecem no painel antes de você contratar.
              </p>
            </div>
            <LinkButton href="/cadastro" size="lg" className="w-full shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-graphite sm:w-auto">
              Criar minha loja grátis
            </LinkButton>
          </div>
        </section>

        <section id="faq" className={`${container} grid scroll-mt-16 gap-8 py-16 md:grid-cols-[14rem_1fr] md:py-24`}>
          <h2 className={h2}>Dúvidas</h2>
          <div className="divide-y divide-border border-y border-border">
            {FAQ_ITEMS.map((item) => (
              <details key={item.question} className="group">
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 text-base font-semibold text-graphite [&::-webkit-details-marker]:hidden">
                  {item.question}
                  <ChevronDownIcon className="h-5 w-5 shrink-0 text-text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none" />
                </summary>
                <p className="max-w-2xl pb-5 text-base text-text-muted">{item.answer}</p>
              </details>
            ))}
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
