# Fidelidade (JON-207)

**Estado:** entregue **desligada**. Ainda não há histórico real de recompra para calibrar; ligar é decisão de cada loja.

## Regra
"A cada N pedidos concluídos, um desconto de R$ X." O dono define N, o valor e o pedido mínimo para usar
(Marketing → Fidelidade). O desconto soma com promoção ou cupom, limitado ao valor dos itens (não abate a entrega).

## Como o cliente é identificado
- No checkout, quem quiser marca "Contar meus pedidos neste aparelho". O navegador guarda um código aleatório daquela
  loja; o banco guarda só o sha256 dele.
- **Telefone não identifica ninguém:** não há consulta nem resgate por telefone ou nome.
- Quem tiver o aparelho (ou o código) usa o benefício. Trocar de aparelho ou limpar o navegador recomeça a contagem.

## Contagem
- Selo: pedido do cartão **concluído** (entregue ou retirado) sem benefício.
- Resgate: pedido com benefício que não foi cancelado. Cancelar devolve o benefício.
- Tudo é calculado dos pedidos; mudar N recalcula o progresso de todos.

## Limites conhecidos
- Só o checkout de entrega do site soma e resgata; mesa, balcão e retirada agendada não.
- Custo do desconto não aparece separado nos relatórios (entra no total de descontos).
- O texto de privacidade mudou e a data legal também: ao publicar, os lojistas precisam aceitar os termos de novo.

## Banco
Migration pendente `supabase/pending/20261222040000_loyalty.sql` (rollback no cabeçalho). Aplicar antes do app.
