# Pedido na mesa por QR Code (JON-205)

## Desenho

- **Mesa** (`restaurant_tables`): nome e um código secreto, que é o que o QR carrega. "Trocar QR" gera outro código; o impresso antes para de valer. Desativar a mesa recusa novos pedidos.
- **Pedido:** `fulfillment_type = 'dine_in'`, sem endereço nem telefone, forma de pagamento `tab` (na conta). Preço, adicionais, item pausado e promoção passam pelo mesmo `create_order` dos outros pedidos.
- **Conta** (`table_bills`): abre no primeiro pedido da mesa e junta os seguintes até o fechamento. Só há uma aberta por mesa.
- **Fechamento:** dono ou equipe escolhe Pix, dinheiro ou cartão. É recusado se houver pedido ainda na cozinha ou se não houver caixa aberto. Pedidos prontos passam a "servido". O valor entra no caixa só aqui, uma vez.
- **Cancelamento:** antes do fechamento, o pedido sai da conta. Depois do fechamento o pedido já é final e não pode ser cancelado.

## Contra pedido feito de fora

Quem tiver o endereço do QR consegue pedir de longe. Os freios são: anti-robô e limites por IP, loja e mesa; no máximo 3 pedidos da mesa esperando confirmação; a loja confirma cada pedido antes de preparar; e o código pode ser trocado. Não há prova de presença na mesa.

## Lançamento pelo garçom (avaliado, não implementado)

Já dá para usar "Abrir link" na tela Mesas (ou ler o QR) no celular do garçom. Uma tela própria, sem limite de pedidos pendentes e com busca de itens, seria um passo seguinte se o uso mostrar necessidade.

## Fora desta versão

Divisão de conta, mais de uma forma de pagamento por conta, taxa de serviço, reserva e transferência de mesa.
