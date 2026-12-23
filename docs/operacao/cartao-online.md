# Cartão online no pedido (JON-214) — desenho; NADA integrado

**Não há provedor, conta, tarifa aprovada nem sandbox autorizado.** O que existe é a base dos estados e um provedor
**simulado** usado só em testes. O checkout não mudou e nenhum pedido é cobrado.

## Provedores (consulta de 23/12/2026) — valores NÃO conferidos
As páginas oficiais de preço estavam bloqueadas pela rede da sessão. Os números abaixo vêm de trechos de busca e
precisam ser conferidos na fonte antes de qualquer decisão.

| Provedor | Crédito à vista (trecho de busca) | Fonte a conferir |
|---|---|---|
| Mercado Pago (Checkout Pro) | 3,98% a 4,98% conforme o prazo; sem mensalidade | https://www.mercadopago.com.br/ferramentas-para-vender/check-out |
| Asaas | 2,99% + valor fixo (R$ 0,49 aparece no trecho); recebe em 32 dias | https://www.asaas.com/precos-e-taxas |
| Stripe | 3,99% + R$ 0,39 (citado por terceiro, não pela Stripe) | https://stripe.com/br/pricing |
| Pagar.me | sem tabela oficial encontrada | https://pagar.me/precos/ |

Ponto de partida sugerido (não decidido): **Mercado Pago**, na conta da própria loja. O repositório já tem leitura de
webhook e conferência pela API, e o PR #29 (Pix da loja) traz o cofre da credencial por loja. Hoje essas peças atendem a
assinatura do MenuNext, não o pedido do cliente.

## Estados
`pending` → `declined` / `expired` → `paid` → `refunded`. O estado só anda para a frente: aviso atrasado não desfaz.

## Fluxo previsto
1. O servidor cria o pedido e o pagamento (`create_online_payment`); o **valor vem do banco**.
2. O cliente paga na página do provedor. O número do cartão nunca passa pelo MenuNext.
3. O provedor avisa. O servidor confere a assinatura, **pergunta o estado ao provedor** e grava com
   `apply_payment_event`, que exige a mesma loja e o mesmo valor e ignora repetição.
4. O painel mostra o estado no detalhe do pedido.

## Falta para integrar (depois da decisão)
- Rota de aviso e adaptador do provedor escolhido; credencial de cada loja cifrada (nunca no Git ou em log).
- Botão no checkout, página de retorno, varredura de pendentes vencidos e reconciliação.
- Decidir se o pedido só entra na cozinha depois de pago (recomendado) e o que fazer com pago de pedido cancelado.
- Estorno parcial e contestação (hoje caem em `amount_mismatch`, para conferência manual).

- Permitir nova tentativa depois de `expired`/`declined`: hoje há um só pagamento por pedido (`order_id` único).

## Decisões e cadastros do dono
1. Provedor e tarifas. 2. Cada loja abre conta própria e autoriza? 3. Quem responde por estorno e contestação.
4. Autorizar um sandbox. 5. Texto de privacidade e termos para pagamento online.

Migration pendente `supabase/pending/20261223040000_online_payments.sql` (rollback no cabeçalho). Não aplicada em produção.
