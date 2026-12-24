# iFood: recepção de pedidos (JON-218)

**Estado: só simulador.** Não há credencial de integrador. Nada foi ligado em produção nem testado contra o iFood.

## O que funciona (local, com eventos simulados)

- `POST /api/webhooks/ifood` com `X-IFood-Signature`; sem `IFOOD_INTEGRATION=simulado` e `IFOOD_WEBHOOK_SECRET` responde 503.
- O pedido entra uma vez na mesma fila do Kanban e da cozinha, com o selo "iFood".
- Evento repetido não faz nada. Fora de ordem, o pedido nunca anda para trás. Cancelamento vale enquanto não concluído, inclusive se chegar antes do "novo pedido".
- Loja sem vínculo é recusada (403) e nada é gravado.
- No caixa, o iFood aparece em uma linha própria e não entra no valor esperado da gaveta. Nos relatórios e no CSV, canal separado.
- Pedido do iFood não vira cadastro em "Clientes" (o telefone é um 0800 do próprio iFood).

## O que não existe

- Buscar o pedido na API (`GET /order/v1.0/orders/{id}`): no simulador os dados vêm no campo `order` do evento.
- Enviar confirmação, despacho ou cancelamento de volta. **O lojista faz isso no Gestor de Pedidos do iFood.**
- Polling, renovação de token e sincronização de cardápio.

## Requisitos (consulta de 23/12/2026, por busca; conferir em developer.ifood.com.br)

- [Polling](https://developer.ifood.com.br/pt-BR/docs/guides/modules/events/polling-overview/): a cada 30 s, confirmando (ack) depois de gravar; evento some depois de 8 h.
- [Webhook](https://developer.ifood.com.br/en-US/docs/guides/modules/events/webhook-overview): só para autenticação centralizada, HTTPS, resposta em até 30 s, assinatura sobre os bytes do corpo.
- [Homologação](https://developer.ifood.com.br/en-US/docs/food/guides/modules/order/homologation): conta de CPF não é aceita; assinatura inválida precisa ser recusada.

**Não confirmado:** algoritmo exato da assinatura (implementado como HMAC-SHA256 em hexadecimal com o segredo do aplicativo), nomes de campos do pedido, prazo para confirmar antes do cancelamento automático e limites de chamadas.

## Mapeamento

| iFood | MenuNext |
| -- | -- |
| `PLC` | Recebido |
| `CFM` | Confirmado |
| `RTP` | Pronto |
| `DSP` | Saiu para entrega (retirada: Pronto) |
| `CON` | Entregue / Retirado |
| `CAN` | Cancelado, com histórico |
| pago no app | pagamento "Pago no iFood" |
| a cobrar na entrega | Dinheiro, Cartão ou Pix, com troco |
| `externalCode` do item | id do produto no MenuNext (leva o item à estação certa da cozinha) |

**Cardápio (desenho, não implementado):** o MenuNext é a origem. Categoria, produto, grupo e opção de adicional viram categoria, item e complementos no iFood, com o id do MenuNext como `externalCode`; "acabou" pausa o item lá. Preço no iFood costuma ser diferente: precisa de um campo próprio antes de sincronizar.

## Para ligar de verdade (dono)

1. CNPJ e conta de desenvolvedor no portal do iFood (a definir se o MenuNext entra como integrador).
2. Aplicativo com credenciais de teste; guardar `clientSecret` só em variável de ambiente.
3. Loja de teste e o `merchantId` de cada lojista. O vínculo é feito pela plataforma, depois de conferir a posse:
   `insert into public.ifood_merchants (restaurant_id, merchant_id) values (...)`. Não há tela de propósito: quem
   digitasse o código de outra loja receberia os pedidos e os dados dos clientes dela.
4. Implementar busca do pedido e ações de volta, e passar na homologação.
5. Revisar termos do iFood e o texto de privacidade (nome e endereço de clientes do iFood passam a ser guardados).

## Decisões em aberto

- Quem arca com cupom do iFood (`benefits`) muda o faturamento da loja; hoje o total é o que o cliente paga.
- Taxas adicionais do iFood entram no subtotal. A comissão do iFood não é calculada.
- Loja com assinatura vencida continua recebendo pedidos do iFood (perder o pedido seria pior).
