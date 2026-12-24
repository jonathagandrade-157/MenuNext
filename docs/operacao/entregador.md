# Entregador (JON-209)

## Acesso: link temporário, sem conta
Um papel novo de usuário foi descartado: as regras do banco tratam qualquer membro da loja como quem vê pedidos,
clientes e caixa; restringir um papel novo exigiria rever cada política, e um erro exporia tudo.
O link só alcança, por funções do servidor, as entregas atribuídas àquele nome e ainda abertas.

- Atribuir: no detalhe do pedido de entrega, digitar o nome → **Atribuir** → enviar o link por WhatsApp.
- O mesmo nome acumula entregas no mesmo link enquanto houver alguma aberta (e até 24 h da última atribuição).
- Entregue, cancelado ou sem entregador: some do link. Sem nada aberto, o link morre e não volta.
- O entregador só marca "Saí para entrega" (pedido pronto) e "Entregue".
- O endereço abre no aplicativo de mapas do aparelho (sem API paga). Sem GPS, roteiro ou acerto financeiro.

## Cuidados
- Quem tiver o link vê o que o entregador vê: trate como senha. O endereço do link pode ficar em registros de acesso
  do provedor de hospedagem.
- "Entregue" pelo link fica no histórico do pedido sem usuário associado.

Migration pendente `supabase/pending/20261223000000_courier.sql` (rollback no cabeçalho). Não aplicada em produção.
