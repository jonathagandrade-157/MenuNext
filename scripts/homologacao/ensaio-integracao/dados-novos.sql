-- Grava dado sintético em cada tabela e coluna criada pelas pendentes, para ver o que cada rollback apaga.
-- Roda uma vez, sobre o banco do ensaio já migrado (lojas ensaio-loja-1 e ensaio-loja-2).
\set ON_ERROR_STOP 1
begin;
do $$
declare
  r uuid; r2 uuid; u uuid; u2 uuid; s uuid; cat uuid; prod uuid; mesa uuid; totem uuid; conta_fechada uuid;
  corrida uuid; pedido uuid; entrega uuid; retirada uuid; ifood uuid; pagamento uuid; balcao uuid; item uuid;
begin
  select id into r from restaurants where slug = 'ensaio-loja-1';
  select id into r2 from restaurants where slug = 'ensaio-loja-2';
  select user_id into u from restaurant_members where restaurant_id = r and role = 'OWNER';
  select user_id into u2 from restaurant_members where restaurant_id = r2 and role = 'OWNER';
  select id into s from cash_sessions where restaurant_id = r and closed_at is null;
  select id into cat from categories where restaurant_id = r;
  select id into prod from products where restaurant_id = r order by name limit 1;

  insert into restaurant_tables (restaurant_id, label) values (r, 'Mesa 1') returning id into mesa;
  insert into restaurant_tables (restaurant_id, label, is_kiosk) values (r, 'Totem', true) returning id into totem;
  insert into table_bills (restaurant_id, table_id, closed_at, closed_by, payment_method, total, cash_session_id)
    values (r, totem, now(), u, 'cash', 40, s) returning id into conta_fechada;

  insert into loyalty_settings (restaurant_id, enabled, orders_required, reward_value, min_order_value) values (r, true, 5, 10, 0);
  insert into courier_runs (restaurant_id, courier_name) values (r, 'Entregador Teste') returning id into corrida;
  insert into scheduling_settings (restaurant_id, enabled, slot_minutes, capacity, min_notice_minutes, max_days_ahead, kitchen_lead_minutes) values (r, true, 30, 5, 60, 3, 30);
  insert into restaurant_delays (restaurant_id, extra_minutes, expires_at) values (r, 20, now() + interval '1 hour');
  insert into restaurant_features (restaurant_id, feature, enabled, updated_by) values (r, 'whatsapp_notices', true, u);
  update categories set station = 'bar' where id = cat;
  insert into category_half_rules (category_id, restaurant_id, max_flavors, price_rule) values (cat, r, 2, 'highest');
  insert into menu_import_keys (restaurant_id, import_key, product_id) values (r, 'ensaio-1', prod);

  -- pedidos de cada canal novo (o gatilho tira a mesa deste parâmetro e abre a conta)
  perform set_config('menunext.table_id', mesa::text, true);
  insert into orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, status, idempotency_key)
    values (r, 9001, 'Mesa Teste', '11999990000', 'dine_in', 'tab', 40, 40, 'received', 'novo-mesa') returning id into pedido;
  insert into order_items (restaurant_id, order_id, product_id, product_name, unit_price, quantity, subtotal, station, flavor_ids)
    values (r, pedido, prod, 'Meio a meio de teste', 40, 1, 40, 'kitchen', array[prod, prod]) returning id into item;
  -- o gatilho cria o cartão a partir deste parâmetro; o benefício usado é anotado depois
  perform set_config('menunext.loyalty_hash', repeat('a', 64), true);
  insert into orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, delivery_street, delivery_number, delivery_neighborhood, delivery_city,
      payment_method, subtotal, delivery_fee, total, status, idempotency_key, courier_run_id, courier_name, promised_min_minutes, promised_max_minutes, stations_done,
      online_payment_status, whatsapp_opt_in_at, discount_amount)
    values (r, 9002, 'Entrega Teste', '11999990001', 'delivery', 'Rua Sintética', '1', 'Centro', 'Cidade Teste', 'pix', 50, 6, 46, 'preparing', 'novo-entrega',
      corrida, 'Entregador Teste', 30, 45, array['kitchen'], 'pending', now(), 10) returning id into entrega;
  perform set_config('menunext.loyalty_hash', '', true);
  update orders set loyalty_discount = 10 where id = entrega;
  perform set_config('menunext.scheduled_for', (now() + interval '1 day')::text, true);
  insert into orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, status, idempotency_key)
    values (r, 9003, 'Retirada Teste', '11999990002', 'pickup', 'pix', 30, 30, 'received', 'novo-retirada') returning id into retirada;
  perform set_config('menunext.scheduled_for', '', true);
  insert into orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, status, idempotency_key, channel, channel_reference)
    values (r, 9004, 'iFood Teste', '11999990003', 'pickup', 'ifood', 25, 25, 'received', 'novo-ifood', 'ifood', '1234') returning id into ifood;

  insert into order_payments (restaurant_id, order_id, provider, provider_ref, amount) values (r, entrega, 'mercadopago', 'ref-ensaio', 46) returning id into pagamento;
  insert into payment_events (provider, event_id, payment_id, status) values ('mercadopago', 'evento-ensaio', pagamento, 'pending');
  insert into order_reviews (order_id, restaurant_id, rating, comment) values (retirada, r, 5, 'avaliação sintética');
  insert into whatsapp_notices (order_id, status) values (entrega, 'preparing') on conflict do nothing;
  insert into ifood_merchants (restaurant_id, merchant_id) values (r, 'merchant-ensaio');
  insert into ifood_orders (external_id, restaurant_id, order_id) values ('externo-ensaio', r, ifood);
  insert into ifood_events (event_id, restaurant_id, external_id, code, result) values ('evento-ifood', r, 'externo-ensaio', 'PLC', 'ok');
  insert into funnel_events (restaurant_id, session_id, step) values (r, gen_random_uuid(), 'visit');
  insert into cart_reminders (restaurant_id, phone, phone_hash) values (r, '11999990004', repeat('b', 64));
  insert into cart_optouts (restaurant_id, phone_hash) values (r, repeat('c', 64));

  -- caixa: suprimento, sangria, venda nova de balcão cancelada e, na loja 2, um fechamento feito já com as pendentes
  insert into orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, status, idempotency_key)
    values (r, 9005, 'Balcão novo', '', 'counter', 'cash', 15, 15, 'picked_up', 'novo-balcao') returning id into balcao;
  insert into cash_movements (restaurant_id, session_id, kind, amount, reason, created_by) values (r, s, 'supply', 50, 'troco', u), (r, s, 'withdrawal', 20, 'compra', u);
  insert into cash_cancellations (restaurant_id, session_id, order_id, amount, payment_method, after_close, cancelled_by) values (r, s, balcao, 15, 'cash', false, u);
  update orders set status = 'cancelled' where id = balcao;

  -- loja 2: conta de mesa fechada no caixa e, em seguida, o caixa fechado
  insert into restaurant_tables (restaurant_id, label) values (r2, 'Mesa 1') returning id into mesa;
  perform set_config('menunext.table_id', mesa::text, true);
  insert into orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, status, idempotency_key)
    values (r2, 9001, 'Mesa da loja 2', '11999990005', 'dine_in', 'tab', 40, 40, 'received', 'novo-mesa-2') returning table_bill_id into conta_fechada;
  update orders set status = 'ready' where idempotency_key = 'novo-mesa-2' and restaurant_id = r2;

  perform set_config('request.jwt.claims', json_build_object('sub', u2, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform table_bill_close(conta_fechada, 'cash');
  perform cash_close(500, 'fechado depois das pendentes');
  reset role;
end $$;
commit;
