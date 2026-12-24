# Cozinha (KDS) — estações e tempo (JON-211)

## O que o KDS já fazia (conferido antes de mudar)
Cronômetro por pedido com marca de atraso, busca, som e aviso do navegador, atualização ao vivo, ressincronização após
queda ou volta da aba, e pedido agendado entrando na hora certa.

## Estações
- Em **Categorias**, escolha a estação de cada categoria (Cozinha, Bar, Outra). Sem nenhuma, nada muda.
- Categoria sem estação, numa loja que usa estações, vai para a Cozinha.
- No KDS, o botão da estação filtra os itens; cada aparelho lembra a sua.
- Em preparo, cada estação marca **Pronto**; o pedido fica pronto quando a última marca.
- A estação é gravada na venda: mudar a categoria não altera pedidos já feitos.
- No painel de **Pedidos**, o avanço manual continua disponível (o operador pode fechar o pedido mesmo sem todas).

Sem impressão automática por estação. Migration pendente `supabase/pending/20261223020000_kds_stations.sql`
(rollback no cabeçalho). Não aplicada em produção.
