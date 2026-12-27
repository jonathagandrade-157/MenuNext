-- Conferência SOMENTE LEITURA para antes e depois de cada passo da publicação. Mostra só contagens, somas e hashes.
-- O corte deixa de fora o que entrar depois: use o MESMO valor em todas as execuções.
--   psql "$DATABASE_URL" -X -v corte="2026-01-01 03:00:00+00" -f conferencia.sql > conferencia-antes.txt
-- Depois: compare os arquivos com diff. Qualquer diferença é critério de aborto.
-- (Pedido antigo que mude de status entre as duas execuções aparece na diferença: rode com a loja parada ou confira o pedido.)
\set ON_ERROR_STOP 1
\pset footer off
begin transaction isolation level repeatable read read only;

select 'pedidos' as item, fulfillment_type || '/' || status as grupo, count(*) as linhas, sum(total) as soma,
       md5(string_agg(concat_ws('|', id, order_number, subtotal, delivery_fee, discount_amount, total, status, payment_method, created_at, updated_at), ';' order by id)) as hash
  from public.orders where created_at < :'corte' group by 1, 2
union all
select 'itens', '-', count(*), sum(subtotal), md5(string_agg(concat_ws('|', id, order_id, product_name, unit_price, quantity, subtotal), ';' order by id))
  from public.order_items where created_at < :'corte'
union all
select 'caixas fechados', '-', count(*), sum(expected_cash), md5(string_agg(concat_ws('|', id, opening_amount, expected_cash, counted_cash, closed_at), ';' order by id))
  from public.cash_sessions where closed_at < :'corte'
union all
select 'cobranças', status, count(*), sum(amount), md5(string_agg(concat_ws('|', id, amount, status, paid_at), ';' order by id))
  from public.billing_payments where created_at < :'corte' group by 1, 2
union all
select 'assinaturas', status, count(*), sum(amount), md5(string_agg(concat_ws('|', id, restaurant_id, status), ';' order by id))
  from public.billing_subscriptions where created_at < :'corte' group by 1, 2
union all
select 'contas', '-', count(*), null, md5(string_agg(concat_ws('|', user_id, name, document), ';' order by user_id))
  from public.profiles where created_at < :'corte'
union all
select 'lojas', '-', count(*), null, md5(string_agg(concat_ws('|', id, slug, status), ';' order by id))
  from public.restaurants where created_at < :'corte'
union all
select 'produtos', '-', count(*), sum(price), md5(string_agg(concat_ws('|', id, name, price), ';' order by id))
  from public.products where created_at < :'corte'
order by 1, 2;

commit;
