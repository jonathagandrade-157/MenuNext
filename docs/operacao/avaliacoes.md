# Avaliação do pedido (JON-208)

- Aparece na página do pedido (e no acompanhamento) quando ele é entregue, retirado ou servido.
- Uma por pedido, nota de 1 a 5 e comentário de até 500 caracteres. Pedido cancelado e venda de balcão não avaliam.
- Só o **dono** vê, em Relacionamento → Avaliações (média e comentários). Nada aparece na vitrine.
- Vale quem tem o link do pedido; não há envio automático de convite.
- O texto de privacidade passou a citar a avaliação.

Migration pendente `supabase/pending/20261222050000_order_reviews.sql` (rollback no cabeçalho). Não aplicada em produção.
