-- MenuNext — JON-28: cupons, promoções e totais (inclui a pendente 20270102000000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".

create function pg_temp.entrar(u uuid) returns void language sql as
  $f$ select set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true) $f$;
create function pg_temp.recusa(q text) returns text language plpgsql as $f$
begin
  execute q;
  return 'ok';
exception when others then
  return case when sqlstate = '22023' then sqlerrm else sqlstate end;
end $f$;
create function pg_temp.pedido(p_key text, p_items jsonb, p_extra jsonb default '{}') returns jsonb language sql as $f$
  select jsonb_build_object('p_slug', 'ct-loja-a', 'p_customer_name', 'Cliente', 'p_customer_phone', '119' || lpad((abs(hashtext(p_key)) % 100000000)::text, 8, '0'),
    'p_fulfillment_type', 'pickup', 'p_payment_method', 'cash', 'p_items', p_items, 'p_idempotency_key', p_key) || p_extra
$f$;
-- cota (o que a tela mostra) e envia com esse total; devolve "total|desconto|fidelidade" gravados, ou o motivo
create function pg_temp.fechar(p_key text, p_items jsonb, p_extra jsonb default '{}', p_token text default null, p_redeem boolean default false)
returns text language plpgsql as $f$
declare
  p jsonb := pg_temp.pedido(p_key, p_items, p_extra);
  q record;
  o record;
  v_reply text;
begin
  select * into q from public.quote_checkout('ct-loja-a',
    case when p ? 'p_table_code' then 'dine_in' else p ->> 'p_fulfillment_type' end, p_items,
    p ->> 'p_delivery_neighborhood', null, p ->> 'p_coupon_code', p_token, p_redeem);
  v_reply := pg_temp.recusa(format('select * from public.create_checkout_order(%s, %L::jsonb, %L, %L)', q.total, p, p_token, p_redeem));
  if v_reply <> 'ok' then return v_reply; end if;
  select x.total, x.discount_amount, x.loyalty_discount into o
    from public.orders x join public.restaurants r on r.id = x.restaurant_id where r.slug = 'ct-loja-a' and x.idempotency_key = p_key;
  if o.total is distinct from q.total or o.discount_amount is distinct from q.discount_amount + q.loyalty_discount or o.loyalty_discount is distinct from q.loyalty_discount then
    return format('cotou %s (-%s -%s), gravou %s (-%s, %s)', q.total, q.discount_amount, q.loyalty_discount, o.total, o.discount_amount, o.loyalty_discount);
  end if;
  return format('%s|%s|%s', o.total, o.discount_amount, o.loyalty_discount);
end $f$;
create function pg_temp.item(p uuid, p_qty int default 1, p_flavors uuid[] default null) returns jsonb language sql as $f$
  select jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('product_id', p, 'quantity', p_qty, 'flavor_ids', to_jsonb(p_flavors))))
$f$;
create function pg_temp.usos(p_code text) returns int language sql as
  $f$ select c.uses_count from public.coupons c join public.restaurants r on r.id = c.restaurant_id where r.slug = 'ct-loja-a' and c.code = p_code $f$;

do $$
declare
  u_owner uuid := gen_random_uuid(); u_staff uuid := gen_random_uuid(); u_other uuid := gen_random_uuid();
  r_a uuid; r_b uuid; cat uuid; grande uuid; burger uuid; cala uuid; muss uuid;
  mesa uuid; vaga timestamptz; sess uuid; token text := gen_random_uuid()::text;
  got record; reply text; v_code text; reason text; n bigint; itens jsonb; meio jsonb; venda jsonb; entrega jsonb;
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_owner, 'owner@ct.test', jsonb_build_object('name','Dona C','phone','11999995941','document','98765432100')),
    (u_staff, 'staff@ct.test', jsonb_build_object('name','Equipe C','phone','11999995942','document','13579246828')),
    (u_other, 'other@ct.test', jsonb_build_object('name','Dono D','phone','11999995943','document','16899535009'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id in (u_owner, u_other);
  insert into public.restaurants (name, slug) values ('Cupom A', 'ct-loja-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Cupom B', 'ct-loja-b') returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values (r_a, u_owner, 'OWNER'), (r_a, u_staff, 'STAFF'), (r_b, u_other, 'OWNER');
  update public.restaurants set onboarding_completed = true, status = 'active', service_pickup = true, service_delivery = true,
    delivery_fee = 5, minimum_order_value = 0, payment_cash = true where id in (r_a, r_b);
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order)
    select r, d, '00:00', '00:00', 1 from unnest(array[r_a, r_b]) r, generate_series(0, 6) d;
  insert into public.categories (restaurant_id, name, display_order) values (r_a, 'Lanches', 1) returning id into cat;
  insert into public.categories (restaurant_id, name, display_order) values (r_a, 'Pizzas', 2) returning id into grande;
  insert into public.products (restaurant_id, category_id, name, price, display_order) values (r_a, cat, 'Burger', 25, 1) returning id into burger;
  insert into public.products (restaurant_id, category_id, name, price, display_order) values (r_a, grande, 'Calabresa', 40, 1) returning id into cala;
  insert into public.products (restaurant_id, category_id, name, price, display_order) values (r_a, grande, 'Mussarela', 45.01, 2) returning id into muss;
  insert into public.category_half_rules values (grande, r_a, 2, 'highest');
  insert into public.restaurant_tables (restaurant_id, label) values (r_a, '1') returning code into mesa;
  insert into public.scheduling_settings (restaurant_id, enabled, slot_minutes, capacity, min_notice_minutes, max_days_ahead, kitchen_lead_minutes)
    values (r_a, true, 30, 50, 30, 2, 30);
  select slot_start into vaga from public._scheduling_slots(r_a, now()) order by slot_start limit 1;

  insert into public.coupons (restaurant_id, code, discount_type, discount_value, min_order_value, max_uses, uses_count, is_active, expires_at) values
    (r_a, 'DEZ', 'percent', 10, null, null, 0, true, null),
    (r_a, 'TERCO', 'percent', 33.33, null, null, 0, true, null),
    (r_a, 'GIGANTE', 'fixed', 500, null, null, 0, true, null),
    (r_a, 'VENCIDO', 'percent', 10, null, null, 0, true, now() - interval '1 minute'),
    (r_a, 'DESLIGADO', 'percent', 10, null, null, 0, false, null),
    (r_a, 'CHEIO', 'percent', 10, null, 1, 1, true, null),
    (r_a, 'MINIMO', 'percent', 10, 100, null, 0, true, null),
    (r_a, 'UMAVEZ', 'percent', 10, null, 1, 0, true, null),
    (r_b, 'DAOUTRA', 'percent', 50, null, null, 0, true, null);

  itens := pg_temp.item(burger);
  meio := pg_temp.item(cala, 1, array[muss]);
  entrega := '{"p_fulfillment_type":"delivery","p_delivery_zip":"01001000","p_delivery_street":"Rua Um","p_delivery_number":"1","p_delivery_neighborhood":"Centro","p_delivery_city":"Cidade","p_delivery_state":"SP"}';

  -- ---------- o caixa aberto antes das vendas ----------
  perform pg_temp.entrar(u_owner); set local role authenticated;
  perform public.cash_open(100);
  reset role; perform set_config('request.jwt.claims', '', true);
  select s.id into sess from public.cash_sessions s where s.restaurant_id = r_a and s.closed_at is null;

  -- ---------- cupons que não valem: a cotação não desconta, o pedido é recusado com o motivo, nada é consumido ----------
  for v_code, reason in select * from (values ('VENCIDO', 'coupon_expired'), ('DESLIGADO', 'coupon_inactive'), ('CHEIO', 'coupon_usage_limit_reached'),
      ('MINIMO', 'coupon_below_minimum_order'), ('DAOUTRA', 'coupon_not_found'), ('NAOEXISTE', 'coupon_not_found')) v loop
    reply := pg_temp.fechar('ruim-' || v_code, itens, jsonb_build_object('p_coupon_code', v_code));
    total := total + 1; if reply <> reason then fails := fails || format('%s: %s', v_code, reply); end if;
    total := total + 1; if exists (select 1 from public.orders where idempotency_key = 'ruim-' || v_code) then fails := fails || format('%s gravou', v_code); end if;
  end loop;
  total := total + 1; if pg_temp.usos('CHEIO') <> 1 or pg_temp.usos('VENCIDO') <> 0 then fails := fails || 'cupom recusado foi consumido'::text; end if;

  -- ---------- consumo e reenvio ----------
  reply := pg_temp.fechar('dez-1', itens, '{"p_coupon_code":"dez"}');
  total := total + 1; if reply <> '22.50|2.50|0.00' then fails := fails || ('cupom 10%: ' || reply); end if;
  total := total + 1; if pg_temp.usos('DEZ') <> 1 then fails := fails || 'uso não contado'::text; end if;
  select * into got from public.create_checkout_order(22.50, pg_temp.pedido('dez-1', itens, '{"p_coupon_code":"DEZ"}'));
  total := total + 1; if got.differs or pg_temp.usos('DEZ') <> 1 then fails := fails || 'reenvio consumiu ou diferiu'::text; end if;
  -- o total mudou: nada gravado, cupom não consumido
  total := total + 1; if pg_temp.recusa(format('select * from public.create_checkout_order(99, %L::jsonb)', pg_temp.pedido('dez-2', itens, '{"p_coupon_code":"DEZ"}'))) <> 'total_changed' or pg_temp.usos('DEZ') <> 1 then fails := fails || 'recusa por total consumiu o cupom'::text; end if;

  -- ---------- arredondamento e nunca negativo ----------
  reply := pg_temp.fechar('terco-1', itens, '{"p_coupon_code":"TERCO"}');
  total := total + 1; if reply <> '16.67|8.33|0.00' then fails := fails || ('33,33% de 25: ' || reply); end if;
  reply := pg_temp.fechar('terco-2', meio, '{"p_coupon_code":"TERCO"}');
  total := total + 1; if reply <> '30.01|15.00|0.00' then fails := fails || ('33,33% de 45,01 meio a meio: ' || reply); end if;
  reply := pg_temp.fechar('gigante-1', itens, '{"p_coupon_code":"GIGANTE"}');
  total := total + 1; if reply <> '0.00|25.00|0.00' then fails := fails || ('fixo maior que o pedido: ' || reply); end if;
  reply := pg_temp.fechar('gigante-2', itens, entrega || '{"p_coupon_code":"GIGANTE"}');
  total := total + 1; if reply <> '5.00|25.00|0.00' then fails := fails || ('fixo maior com entrega (sobra a taxa): ' || reply); end if;

  -- ---------- cupom e promoção não acumulam ----------
  insert into public.promotions (restaurant_id, name, discount_type, discount_value) values (r_a, 'Semana', 'percent', 20);
  select pg_temp.usos('DEZ') into n;
  reply := pg_temp.fechar('promo-1', itens, '{"p_coupon_code":"DEZ"}');
  total := total + 1; if reply <> '20.00|5.00|0.00' then fails := fails || ('promoção maior que o cupom: ' || reply); end if;
  total := total + 1; if pg_temp.usos('DEZ') <> n then fails := fails || 'cupom perdedor foi consumido'::text; end if;
  update public.promotions set discount_value = 10 where restaurant_id = r_a;
  reply := pg_temp.fechar('promo-2', itens, '{"p_coupon_code":"DEZ"}');
  select * into got from public.orders where idempotency_key = 'promo-2';
  total := total + 1; if reply <> '22.50|2.50|0.00' or got.coupon_code <> 'DEZ' or got.promotion_name is not null or pg_temp.usos('DEZ') <> n + 1 then fails := fails || ('empate fica com o cupom: ' || reply); end if;
  update public.promotions set discount_value = 20 where restaurant_id = r_a;

  -- ---------- todos os canais com a promoção: tela = gravado ----------
  total := total + 1; reply := pg_temp.fechar('canal-retirada', meio); if reply <> '36.01|9.00|0.00' then fails := fails || ('retirada: ' || reply); end if;
  total := total + 1; reply := pg_temp.fechar('canal-entrega', meio, entrega); if reply <> '41.01|9.00|0.00' then fails := fails || ('entrega: ' || reply); end if;
  total := total + 1; reply := pg_temp.fechar('canal-agendado', meio, jsonb_build_object('p_scheduled_for', vaga)); if reply <> '36.01|9.00|0.00' then fails := fails || ('agendado: ' || reply); end if;
  total := total + 1; reply := pg_temp.fechar('canal-mesa', meio, jsonb_build_object('p_table_code', mesa)); if reply <> '36.01|9.00|0.00' then fails := fails || ('mesa e totem: ' || reply); end if;

  -- ---------- balcão: só grava o total visto ----------
  venda := pg_temp.pedido('balcao-1', meio, '{"p_coupon_code":"TERCO"}');
  total := total + 1; if has_function_privilege('anon', 'public.create_counter_checkout_order(numeric,jsonb)', 'execute') then fails := fails || 'balcão aberto ao anônimo'::text; end if;
  perform pg_temp.entrar(u_other); set local role authenticated;
  reply := pg_temp.recusa(format('select * from public.create_counter_checkout_order(30.01, %L::jsonb)', venda));
  total := total + 1; if reply = 'ok' then fails := fails || 'outra loja vendeu no balcão'::text; end if;
  perform pg_temp.entrar(u_staff);
  select pg_temp.recusa(format('select * from public.create_counter_checkout_order(36.01, %L::jsonb)', venda)) into reply;
  reset role;
  total := total + 1; if reply <> 'total_changed' or exists (select 1 from public.orders where idempotency_key = 'balcao-1') or pg_temp.usos('TERCO') <> 2 then fails := fails || ('total antigo no balcão: ' || reply); end if;
  set local role authenticated;
  select * into got from public.create_counter_checkout_order(30.01, venda);
  total := total + 1; if got.differs or got.total <> 30.01 then fails := fails || 'venda da equipe no balcão'::text; end if;
  select * into got from public.create_counter_checkout_order(99, venda);
  total := total + 1; if not got.differs or got.total <> 30.01 then fails := fails || 'reenvio com outro total'::text; end if;
  reset role; perform set_config('request.jwt.claims', '', true);
  total := total + 1; if (select count(*) from public.orders where idempotency_key = 'balcao-1') <> 1 or pg_temp.usos('TERCO') <> 3 then fails := fails || 'reenvio do balcão duplicou ou consumiu'::text; end if;

  -- ---------- caixa: o que entrou é o que foi gravado ----------
  -- regra atual: só a venda de balcão entra no caixa; entrega, retirada, agendado e mesa ficam fora (JON-29)
  select t.total_sales into got from public._cash_session_sales(sess) t;
  total := total + 1; if got.total_sales is distinct from 30.01 then fails := fails || format('caixa: %s', got.total_sales); end if;
  total := total + 1; if exists (select 1 from public.orders o where o.restaurant_id = r_a and (o.cash_session_id is not null) <> (o.fulfillment_type = 'counter')) then fails := fails || 'canal errado no caixa'::text; end if;

  -- ---------- fidelidade + cupom + promoção + meio a meio ----------
  perform pg_temp.entrar(u_owner); set local role authenticated;
  perform public.set_loyalty_settings(true, 2, 100, 0);
  reset role; perform set_config('request.jwt.claims', '', true);
  perform pg_temp.fechar('selo-1', itens, '{}', token);
  perform pg_temp.fechar('selo-2', itens, '{}', token);
  update public.orders set status = 'picked_up' where restaurant_id = r_a and idempotency_key in ('selo-1', 'selo-2');
  -- prêmio maior que o que sobra: zera a comida, sobra a taxa
  reply := pg_temp.fechar('tudo-1', meio, entrega || '{"p_coupon_code":"DEZ"}', token, true);
  total := total + 1; if reply <> '5.00|45.01|36.01' then fails := fails || ('tudo junto, prêmio grande: ' || reply); end if;
  update public.orders set status = 'cancelled' where idempotency_key = 'tudo-1';
  update public.loyalty_settings set reward_value = 7 where restaurant_id = r_a;
  reply := pg_temp.fechar('tudo-2', meio, entrega || '{"p_coupon_code":"TERCO"}', token, true);
  total := total + 1; if reply <> '28.01|22.00|7.00' then fails := fails || ('tudo junto, cupom vence a promoção: ' || reply); end if;
  total := total + 1; if exists (select 1 from public.orders o where o.restaurant_id = r_a and (o.total < 0 or o.discount_amount > o.subtotal)) then fails := fails || 'total negativo ou desconto maior que a comida'::text; end if;

  -- ---------- último uso e cancelamento ----------
  delete from public.promotions where restaurant_id = r_a;
  reply := pg_temp.fechar('uma-1', itens, '{"p_coupon_code":"UMAVEZ"}');
  total := total + 1; if reply <> '22.50|2.50|0.00' then fails := fails || ('último uso: ' || reply); end if;
  total := total + 1; reply := pg_temp.fechar('uma-2', itens, '{"p_coupon_code":"UMAVEZ"}'); if reply <> 'coupon_usage_limit_reached' then fails := fails || ('passou do limite: ' || reply); end if;
  -- regra atual: cancelar o pedido NÃO devolve o uso do cupom
  update public.orders set status = 'cancelled' where idempotency_key = 'uma-1';
  total := total + 1; if pg_temp.usos('UMAVEZ') <> 1 then fails := fails || 'a regra de cancelamento mudou'::text; end if;
  -- venda de balcão cancelada sai do caixa
  perform pg_temp.entrar(u_owner); set local role authenticated;
  select public_id into got from public.create_counter_checkout_order(25, pg_temp.pedido('balcao-2', itens));
  perform public.cancel_order((select o.id from public.orders o where o.idempotency_key = 'balcao-2'), 'engano');
  reset role; perform set_config('request.jwt.claims', '', true);
  select t.total_sales into got from public._cash_session_sales(sess) t;
  total := total + 1; if got.total_sales is distinct from 30.01 then fails := fails || format('caixa conta venda cancelada: %s', got.total_sales); end if;

  if fails = '{}' then raise exception 'RESULTADO: OK | % verificacoes', total;
  else raise exception 'RESULTADO: FALHOU (%) | %: %', array_length(fails, 1), total, array_to_string(fails, '; ');
  end if;
end $$;
