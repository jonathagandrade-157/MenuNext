# Aviso ao cliente pelo WhatsApp

## O que existe hoje (sem custo, sem credencial, sem migration)

No detalhe do pedido (Painel → Pedidos, Kanban e Histórico) há o botão **"Avisar no WhatsApp"**. Ele abre o
WhatsApp de quem está usando o painel (celular ou WhatsApp Web) com a mensagem do **status atual** já escrita:

| Status | Mensagem (resumo) |
| --- | --- |
| Recebido | "Recebemos seu pedido #N na Loja. Total: R$ X." + link de acompanhamento |
| Confirmado / Em preparo | "...foi confirmado" / "...está sendo preparado" + link |
| Pronto | retirada: "pronto para retirada"; entrega: "logo sai para entrega" + link |
| Saiu para entrega | "...saiu para entrega" + link |
| Entregue / Retirado | agradecimento (sem link) |
| Cancelado | aviso e convite para responder (sem link) |

* **Nada é enviado sozinho.** A pessoa revisa e toca em enviar. O MenuNext não fala com o WhatsApp, não guarda
  nada novo e não manda o telefone a nenhum serviço: o link `wa.me` só abre o app.
* Telefone inválido (ex.: venda de balcão sem telefone) → o botão não aparece.
* O link de acompanhamento é a página pública do pedido (`/loja/<slug>/pedido/<id>/rastreamento`), a mesma que
  o cliente já recebe ao finalizar. O id do pedido não é adivinhável.
* Código: `src/lib/whatsappNotify.ts` (testes em `whatsappNotify.test.ts`).

## Envio automático (JON-215) — base pronta, **sem envio real**

Só com `WHATSAPP_NOTICES=simulado` (ausente por padrão): o checkout de entrega mostra a opção, desmarcada, e cada
status gera um aviso na fila, processado por um remetente **simulado** que não manda nada. Não ligar em produção: o
cliente acharia que vai receber mensagem.

- Consentimento por pedido, com data (`orders.whatsapp_opt_in_at`). Sem ele nada entra na fila.
- Um aviso por pedido e status; até 3 tentativas; aviso com mais de 1 hora é descartado.
- Só sai o aviso do status atual: se o pedido já mudou de etapa, o anterior (inclusive reenvio) é descartado.
- O envio roda depois da resposta: falha nunca trava o pedido, e o botão manual continua.
- A fila não guarda telefone, e o telefone não vai para log.
- `WHATSAPP_NOTICES_ORIGIN` define o endereço do link de acompanhamento (nunca o cabeçalho do visitante).

### Custos (consulta de 23/12/2026) — NÃO conferidos na Meta
O site oficial não estava acessível. Fontes de terceiros citam utilidade no Brasil a partir de **R$ 0,035 por mensagem**
(outra fonte: R$ 0,04 a 0,05) e cobrança também das mensagens de serviço desde 01/10/2026. Conferir em
https://whatsappbusiness.com/pt-br/products/platform-pricing/ e na tabela da Meta antes de decidir.

### Falta para enviar de verdade (decisão do dono)
1. Conta Meta Business verificada e número exclusivo; quem paga (plataforma ou cada loja).
2. Modelos de mensagem aprovados. 3. Remetente real com a API oficial (bibliotecas não oficiais não serão usadas),
token só no servidor. 4. Forma de parar de receber e proteção contra pedido falso com telefone de terceiro.
5. Retentativas sem depender de novo movimento (hoje a fila só é processada quando um pedido é criado ou muda).

Migration pendente `supabase/pending/20261223050000_whatsapp_notices.sql` (rollback no cabeçalho). Não aplicada em produção.
