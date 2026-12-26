# Funil de pedidos (JON-210)

Painel → Insights (só o dono). Últimos 30 dias: visitas → sacola → checkout → pedido.

- **Visita**: uma aba do navegador aberta na loja (recarregar não conta de novo). A página de um pedido já feito não conta.
- **Sacola**: a aba teve item na sacola. **Checkout**: chegou a `/checkout` ou `/agendar` com itens.
- **Pedido**: a aba enviou um pedido com sucesso (mais de um pedido na mesma aba conta uma vez).
- Motivos (só de quem não comprou): fora da área de entrega, item indisponível, falha ao enviar. O resto é "sem motivo
  conhecido". "Falha ao enviar" inclui recusas como pedido mínimo ou limite de tentativas.

## Privacidade e limites
Código aleatório por aba e por loja, sem nome, telefone, endereço ou IP gravado. Limite por IP no servidor e teto de
5.000 códigos novos por loja por dia. Retenção: registros com mais de 90 dias são apagados quando a loja recebe uma
visita nova. A rotina de `limpeza.md`, quando agendada, apaga também nas lojas sem visita.

Contagem aproximada: navegador sem armazenamento ou bloqueador não conta, e visitas do próprio dono à loja contam.
O pedido é informado pelo navegador; para vendas use o financeiro.

Migration pendente `supabase/pending/20261223010000_order_funnel.sql` (rollback no cabeçalho). Não aplicada em produção.
