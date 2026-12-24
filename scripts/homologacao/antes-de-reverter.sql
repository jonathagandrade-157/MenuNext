-- Rode ANTES de desfazer qualquer pendente, numa sessão separada da reversão (psql -f, ou o editor SQL):
--   psql "$DATABASE_URL" -f scripts/homologacao/antes-de-reverter.sql > antes-de-reverter.txt
-- Só lê. Cria duas visões temporárias (somem ao fechar a sessão). Precisa das 21 pendentes aplicadas.
--   1. antes_de_reverter: o que resolver primeiro. O ideal é voltar vazia.
--   2. totais_antes_de_reverter: caixas fechados. GUARDE o resultado: "total_se_desfizer_o_f06" mostra o que o
--      histórico passa a exibir se a 20261212020000 for desfeita (contas de mesa e outros somem do total).

create temp view antes_de_reverter as
with abertos as (
  select o.* from public.orders o where o.status not in ('delivered', 'picked_up', 'cancelled')
), itens as (
  select restaurant_id, 'pedido de mesa ou iFood em aberto: concluir ou cancelar' as motivo, '#' || order_number as referencia, status as situacao
    from abertos where fulfillment_type = 'dine_in' or payment_method in ('tab', 'ifood') or channel is not null
  union all
  select b.restaurant_id, 'conta de mesa não fechada: fechar no caixa', t.label, 'aberta'
    from public.table_bills b join public.restaurant_tables t on t.id = b.table_id where b.closed_at is null
  union all
  select restaurant_id, 'retirada agendada: o horário combinado é apagado', '#' || order_number || ' ' || to_char(scheduled_for at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI'), status
    from abertos where scheduled_for is not null
  union all
  select o.restaurant_id, 'pagamento online pendente: o registro da cobrança é apagado', '#' || o.order_number || ' ' || p.provider || ' ' || p.provider_ref, o.status
    from public.order_payments p join public.orders o on o.id = p.order_id where p.status = 'pending'
  union all
  select restaurant_id, 'entrega com link de entregador: o link para de funcionar', '#' || order_number || ' ' || coalesce(courier_name, ''), status
    from abertos where courier_run_id is not null
  union all
  select restaurant_id, 'caixa aberto: fechar antes, senão o esperado perde as contas de mesa', to_char(opened_at at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI'), 'aberto'
    from public.cash_sessions where closed_at is null
)
select r.slug as loja, i.motivo, i.referencia, i.situacao
  from itens i join public.restaurants r on r.id = i.restaurant_id;

create temp view totais_antes_de_reverter as
select r.slug as loja, s.id as caixa, s.opened_at as aberto_em, s.closed_at as fechado_em,
       s.frozen_orders_count as vendas, s.frozen_total_sales as total,
       s.frozen_cash_sales as dinheiro, s.frozen_pix_sales as pix, s.frozen_card_sales as cartao,
       s.frozen_supplies as suprimentos, s.frozen_withdrawals as sangrias,
       s.expected_cash as esperado, s.counted_cash as contado,
       t.total_sales as total_se_desfizer_o_f06
  from public.cash_sessions s
  join public.restaurants r on r.id = s.restaurant_id
 cross join lateral public._cash_totals(s.restaurant_id, s.opened_at, s.closed_at) t
 where s.closed_at is not null;

select * from antes_de_reverter order by loja, motivo, referencia;
select * from totais_antes_de_reverter order by loja, aberto_em;
