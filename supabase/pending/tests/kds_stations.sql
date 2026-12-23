-- MenuNext — JON-211: cozinha por estação (pendente 20261223020000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".

do $$
declare
  u_owner_a uuid := gen_random_uuid();
  u_staff_a uuid := gen_random_uuid();
  u_owner_b uuid := gen_random_uuid();
  r_a uuid; r_b uuid; c_food uuid; c_drink uuid; c_none uuid; p_food uuid; p_drink uuid; p_none uuid; p_b uuid;
  o1 uuid; o_b uuid; o2 uuid; res public.orders; n bigint; st text;
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_owner_a, 'owner-a@kd.test', jsonb_build_object('name','Dona A','phone','11999996001','document','98765432100')),
    (u_staff_a, 'staff-a@kd.test', jsonb_build_object('name','Equipe A','phone','11999996002','document','13579246828')),
    (u_owner_b, 'owner-b@kd.test', jsonb_build_object('name','Dono B','phone','11999996003','document','11144477735'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id in (u_owner_a, u_owner_b);
  insert into public.restaurants (name, slug) values ('Estacao A', 'kd-loja-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Estacao B', 'kd-loja-b') returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values
    (r_a, u_owner_a, 'OWNER'), (r_a, u_staff_a, 'STAFF'), (r_b, u_owner_b, 'OWNER');
  insert into public.categories (restaurant_id, name, display_order) values (r_a, 'Lanches', 1) returning id into c_food;
  insert into public.categories (restaurant_id, name, display_order) values (r_a, 'Bebidas', 2) returning id into c_drink;
  insert into public.categories (restaurant_id, name, display_order) values (r_a, 'Outros', 3) returning id into c_none;
  insert into public.products (restaurant_id, category_id, name, price, display_order) values (r_a, c_food, 'Lanche', 20, 1) returning id into p_food;
  insert into public.products (restaurant_id, category_id, name, price, display_order) values (r_a, c_drink, 'Suco', 8, 2) returning id into p_drink;
  insert into public.products (restaurant_id, category_id, name, price, display_order) values (r_a, c_none, 'Brinde', 1, 3) returning id into p_none;

  -- loja sem estações: itens sem estação e nada para marcar
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key, status)
    values (r_a, 1, 'C1', '11999990001', 'pickup', 'pix', 28, 28, 'kd-1', 'preparing') returning id into o2;
  insert into public.order_items (restaurant_id, order_id, product_id, product_name, unit_price, quantity, subtotal, station)
    values (r_a, o2, p_food, 'Lanche', 20, 1, 20, 'bar');
  total := total + 1;
  select count(*) into n from public.order_items where order_id = o2 and station is not null;
  if n <> 0 then fails := fails || 'loja sem estacao ganhou estacao'::text; end if;

  update public.categories set station = 'kitchen' where id = c_food;
  update public.categories set station = 'bar' where id = c_drink;
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key, status)
    values (r_a, 2, 'C2', '11999990002', 'pickup', 'pix', 29, 29, 'kd-2', 'confirmed') returning id into o1;
  insert into public.order_items (restaurant_id, order_id, product_id, product_name, unit_price, quantity, subtotal) values
    (r_a, o1, p_food, 'Lanche', 20, 1, 20), (r_a, o1, p_drink, 'Suco', 8, 1, 8), (r_a, o1, p_none, 'Brinde', 1, 1, 1);
  total := total + 1;  -- categoria sem estação cai na cozinha
  select string_agg(product_name || ':' || station, ',' order by product_name) into st from public.order_items where order_id = o1;
  if st <> 'Brinde:kitchen,Lanche:kitchen,Suco:bar' then fails := fails || st; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  total := total + 1;  -- antes do preparo não marca
  begin perform public.mark_station_ready(o1, 'bar'); fails := fails || 'marcou antes do preparo'::text;
  exception when others then if sqlerrm <> 'status_conflict' then fails := fails || sqlerrm; end if; end;
  res := public.advance_order_status(o1, 'confirmed');
  total := total + 1;  -- primeira estação não deixa o pedido pronto
  res := public.mark_station_ready(o1, 'bar');
  res := public.mark_station_ready(o1, 'bar');
  if res.status <> 'preparing' or res.stations_done <> array['bar'] then fails := fails || format('1a: %s %s', res.status, res.stations_done); end if;
  total := total + 1;
  begin perform public.mark_station_ready(o1, 'other'); fails := fails || 'estacao que o pedido nao tem'::text;
  exception when others then if sqlerrm <> 'invalid_station' then fails := fails || sqlerrm; end if; end;
  total := total + 1;  -- a última fecha; repetir não duplica
  res := public.mark_station_ready(o1, 'kitchen');
  res := public.mark_station_ready(o1, 'kitchen');
  res := public.mark_station_ready(o1, 'bar');
  select count(*) into n from public.order_status_history where order_id = o1 and to_status = 'ready';
  if res.status <> 'ready' or res.ready_at is null or n <> 1 then fails := fails || format('2a: %s, historico %s', res.status, n); end if;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_b, 'role', 'authenticated')::text, true);
  set local role authenticated;
  total := total + 1;
  begin perform public.mark_station_ready(o1, 'bar'); fails := fails || 'outra loja marcou'::text;
  exception when others then if sqlerrm <> 'not_authorized' then fails := fails || sqlerrm; end if; end;
  reset role;
  perform set_config('request.jwt.claims', '', true);

  total := total + 1;
  if has_function_privilege('anon', 'public.mark_station_ready(uuid,text)', 'EXECUTE') then fails := fails || 'anon executa'::text; end if;

  total := total + 1;  -- loja B não herda estações da loja A
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key, status)
    values (r_b, 1, 'CB', '11999990003', 'pickup', 'pix', 20, 20, 'kd-b', 'preparing') returning id into o_b;
  insert into public.order_items (restaurant_id, order_id, product_id, product_name, unit_price, quantity, subtotal)
    values (r_b, o_b, p_food, 'Alheio', 20, 1, 20);
  select count(*) into n from public.order_items where order_id = o_b and station is not null;
  if n <> 0 then fails := fails || 'loja B com estacao'::text; end if;

  if cardinality(fails) = 0 then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  end if;
  raise exception 'RESULTADO: FALHOU (%) | % verificacoes | %', cardinality(fails), total, array_to_string(fails, ' ## ');
end $$;
