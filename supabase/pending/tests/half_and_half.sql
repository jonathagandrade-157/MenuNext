-- MenuNext — JON-204: pizza meio a meio (pendente 20261231000000).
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
-- pedido de retirada em dinheiro, um telefone por chamada (o limite anti-inundação é por telefone)
create function pg_temp.pedido(p_items jsonb, p_key text) returns jsonb language sql as $f$
  select jsonb_build_object('p_slug', 'mm-loja-a', 'p_customer_name', 'Cliente', 'p_customer_phone', '119' || lpad((abs(hashtext(p_key)) % 100000000)::text, 8, '0'),
    'p_fulfillment_type', 'pickup', 'p_payment_method', 'cash', 'p_items', p_items, 'p_idempotency_key', p_key)
$f$;
create function pg_temp.pedir(p_items jsonb, p_key text, p_total numeric) returns text language sql as $f$
  select pg_temp.recusa(format('select * from public.create_checkout_order(%s, %L::jsonb)', p_total, pg_temp.pedido(p_items, p_key)))
$f$;
-- o total que a tela mostra (quote_checkout) é o mesmo que vai no pedido
create function pg_temp.cotar(p jsonb) returns numeric language sql as $f$
  select q.total from public.quote_checkout(p ->> 'p_slug', p ->> 'p_fulfillment_type', p -> 'p_items', p ->> 'p_delivery_neighborhood', null, p ->> 'p_coupon_code') q
$f$;
create function pg_temp.fechar(p_items jsonb, p_key text, p_expected numeric, p_extra jsonb default '{}') returns text language plpgsql as $f$
declare
  p jsonb := pg_temp.pedido(p_items, p_key) || p_extra;
  v_quoted numeric;
  v_saved numeric;
  v_reply text;
begin
  v_quoted := pg_temp.cotar(p);
  v_reply := pg_temp.recusa(format('select * from public.create_checkout_order(%s, %L::jsonb)', v_quoted, p));
  if v_reply <> 'ok' then return format('%s (cotou %s)', v_reply, v_quoted); end if;
  select o.total into v_saved from public.orders o where o.idempotency_key = p_key;
  if v_quoted <> p_expected or v_saved <> p_expected then return format('cotou %s, gravou %s', v_quoted, v_saved); end if;
  return 'ok';
end $f$;
create function pg_temp.item(p uuid, p_flavors uuid[] default null, p_addons uuid[] default '{}', p_qty int default 1) returns jsonb language sql as $f$
  select jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('product_id', p, 'quantity', p_qty,
    'addon_ids', to_jsonb(p_addons), 'flavor_ids', to_jsonb(p_flavors))))
$f$;

do $$
declare
  u_owner uuid := gen_random_uuid(); u_staff uuid := gen_random_uuid(); u_other uuid := gen_random_uuid();
  r_a uuid; r_b uuid; g uuid; m uuid; cat_b uuid;
  calabresa uuid; mussarela uuid; portuguesa uuid; igual uuid; pausada uuid; media uuid; de_fora uuid;
  borda uuid; extra uuid; catupiry uuid; bacon uuid;
  got record; o record; rep jsonb; itens jsonb; dest jsonb; n bigint; pub uuid;
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_owner, 'owner@mm.test', jsonb_build_object('name','Dona M','phone','11999995841','document','98765432100')),
    (u_staff, 'staff@mm.test', jsonb_build_object('name','Equipe M','phone','11999995842','document','13579246828')),
    (u_other, 'other@mm.test', jsonb_build_object('name','Dono N','phone','11999995843','document','16899535009'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id in (u_owner, u_other);
  insert into public.restaurants (name, slug) values ('Meio A', 'mm-loja-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Meio B', 'mm-loja-b') returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values (r_a, u_owner, 'OWNER'), (r_a, u_staff, 'STAFF'), (r_b, u_other, 'OWNER');
  update public.restaurants set onboarding_completed = true, status = 'active', service_pickup = true, minimum_order_value = 0 where id in (r_a, r_b);
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order)
    select r_a, d, '00:00', '00:00', 1 from generate_series(0, 6) d;
  insert into public.categories (restaurant_id, name, display_order) values (r_a, 'Pizzas G', 1) returning id into g;
  insert into public.categories (restaurant_id, name, display_order) values (r_a, 'Pizzas M', 2) returning id into m;
  insert into public.categories (restaurant_id, name, display_order) values (r_b, 'Pizzas G', 1) returning id into cat_b;
  insert into public.products (restaurant_id, category_id, name, price, display_order) values (r_a, g, 'Calabresa', 40.00, 1) returning id into calabresa;
  insert into public.products (restaurant_id, category_id, name, price, display_order) values (r_a, g, 'Mussarela', 45.01, 2) returning id into mussarela;
  insert into public.products (restaurant_id, category_id, name, price, display_order) values (r_a, g, 'Portuguesa', 50.00, 3) returning id into portuguesa;
  insert into public.products (restaurant_id, category_id, name, price, display_order) values (r_a, g, 'Frango', 45.01, 4) returning id into igual;
  insert into public.products (restaurant_id, category_id, name, price, display_order, is_available) values (r_a, g, 'Pausada', 60, 5, false) returning id into pausada;
  insert into public.products (restaurant_id, category_id, name, price, display_order) values (r_a, m, 'Calabresa M', 30, 1) returning id into media;
  insert into public.products (restaurant_id, category_id, name, price, display_order) values (r_b, cat_b, 'De fora', 1, 1) returning id into de_fora;
  insert into public.addon_groups (restaurant_id, name, display_order) values (r_a, 'Borda', 1) returning id into borda;
  insert into public.addon_groups (restaurant_id, name, display_order) values (r_a, 'Extra', 2) returning id into extra;
  insert into public.addons (restaurant_id, addon_group_id, name, price, display_order) values (r_a, borda, 'Catupiry', 8, 1) returning id into catupiry;
  insert into public.addons (restaurant_id, addon_group_id, name, price, display_order) values (r_a, extra, 'Bacon', 3, 1) returning id into bacon;
  insert into public.product_addon_groups (restaurant_id, product_id, addon_group_id, display_order) values (r_a, calabresa, borda, 1), (r_a, mussarela, extra, 1);

  -- nada ligado por padrão
  itens := pg_temp.item(calabresa, array[mussarela]);
  total := total + 1; if pg_temp.pedir(itens, 'mm-0', 45.01) <> 'half_not_allowed' then fails := fails || 'ligado sem o lojista'::text; end if;

  -- quem configura: só o dono, só a própria categoria; a vitrine lê
  perform pg_temp.entrar(u_staff); set local role authenticated;
  total := total + 1; if pg_temp.recusa(format($q$insert into public.category_half_rules values (%L, %L, 2, 'highest')$q$, g, r_a)) <> '42501' then fails := fails || 'equipe configura'::text; end if;
  perform pg_temp.entrar(u_other);
  total := total + 1; if pg_temp.recusa(format($q$insert into public.category_half_rules values (%L, %L, 2, 'highest')$q$, g, r_a)) <> '42501' then fails := fails || 'outro lojista configura'::text; end if;
  total := total + 1; if pg_temp.recusa(format($q$insert into public.category_half_rules values (%L, %L, 2, 'highest')$q$, g, r_b)) <> '42501' then fails := fails || 'categoria de outra loja'::text; end if;
  perform pg_temp.entrar(u_owner);
  total := total + 1; if pg_temp.recusa(format($q$insert into public.category_half_rules values (%L, %L, 5, 'highest')$q$, g, r_a)) <> '23514' then fails := fails || 'mais de 4 sabores'::text; end if;
  insert into public.category_half_rules values (g, r_a, 2, 'highest');
  reset role; set local role anon;
  total := total + 1; if (select count(*) from public.category_half_rules where restaurant_id = r_a) <> 1 then fails := fails || 'vitrine não lê a regra'::text; end if;
  total := total + 1; if pg_temp.recusa(format($q$select * from public._half_and_half(%L, %L, '[]')$q$, r_a, calabresa)) <> '42501' then fails := fails || 'função interna exposta'::text; end if;
  reset role;

  -- maior valor, gravado com nome e sabores; total errado vindo do navegador é recusado
  total := total + 1; if pg_temp.pedir(itens, 'mm-adulterado', 40.00) <> 'total_changed' then fails := fails || 'preço do navegador aceito'::text; end if;
  total := total + 1; if pg_temp.pedir(itens, 'mm-1', 45.01) <> 'ok' then fails := fails || 'maior valor'::text; end if;
  select i.product_name, i.unit_price, i.subtotal, i.flavor_ids, i.product_id, ord.public_id, ord.total into got
    from public.order_items i join public.orders ord on ord.id = i.order_id where ord.idempotency_key = 'mm-1';
  total := total + 1; if got.product_name <> 'Meio a meio: Calabresa / Mussarela' or got.unit_price <> 45.01 or got.subtotal <> 45.01
    or got.flavor_ids <> array[mussarela] or got.product_id <> calabresa then fails := fails || ('item gravado: ' || got::text); end if;
  pub := got.public_id;
  set local role service_role;
  select items into rep from public.get_public_order_repeat('mm-loja-a', pub);
  reset role;
  total := total + 1; if rep->0->'flavor_ids' <> to_jsonb(array[mussarela]) then fails := fails || 'repetir sem os sabores'::text; end if;

  -- reenvio: igual não difere; trocar o sabor por outro de mesmo preço difere
  select differs into o from public.create_checkout_order(45.01, pg_temp.pedido(itens, 'mm-1'));
  total := total + 1; if o.differs then fails := fails || 'reenvio igual'::text; end if;
  select differs into o from public.create_checkout_order(45.01, pg_temp.pedido(pg_temp.item(calabresa, array[igual]), 'mm-1'));
  total := total + 1; if not o.differs then fails := fails || 'troca de sabor passou como reenvio'::text; end if;

  -- média com centavo ímpar: (40,00 + 45,01) / 2 = 42,505 -> 42,51
  update public.category_half_rules set price_rule = 'average' where category_id = g;
  total := total + 1; if pg_temp.pedir(itens, 'mm-2', 42.51) <> 'ok' then fails := fails || 'média'::text; end if;
  -- preço mudou entre a sacola e o envio
  update public.products set price = 47.01 where id = mussarela;
  total := total + 1; if pg_temp.pedir(itens, 'mm-3', 42.51) <> 'total_changed' then fails := fails || 'preço mudado passou'::text; end if;
  update public.products set price = 45.01 where id = mussarela;

  -- quantos sabores
  itens := pg_temp.item(calabresa, array[mussarela, portuguesa]);
  total := total + 1; if pg_temp.pedir(itens, 'mm-4', 45.00) <> 'too_many_flavors' then fails := fails || 'passou do máximo'::text; end if;
  update public.category_half_rules set max_flavors = 3 where category_id = g;
  total := total + 1; if pg_temp.pedir(itens, 'mm-5', 45.00) <> 'ok' then fails := fails || 'três sabores'::text; end if;
  total := total + 1; if not exists (select 1 from public.order_items i join public.orders ord on ord.id = i.order_id
    where ord.idempotency_key = 'mm-5' and i.product_name = '3 sabores: Calabresa / Mussarela / Portuguesa') then fails := fails || 'nome com três'::text; end if;

  -- sabores que não valem
  total := total + 1; if pg_temp.pedir(pg_temp.item(calabresa, array[pausada]), 'mm-6', 1) <> 'flavor_unavailable' then fails := fails || 'sabor pausado'::text; end if;
  total := total + 1; if pg_temp.pedir(pg_temp.item(calabresa, array[media]), 'mm-7', 1) <> 'flavor_category_mismatch' then fails := fails || 'outro tamanho'::text; end if;
  total := total + 1; if pg_temp.pedir(pg_temp.item(calabresa, array[de_fora]), 'mm-8', 1) <> 'flavor_not_found' then fails := fails || 'sabor de outra loja'::text; end if;
  total := total + 1; if pg_temp.pedir(pg_temp.item(calabresa, array[calabresa]), 'mm-9', 1) <> 'invalid_flavors'
    or pg_temp.pedir(pg_temp.item(calabresa, array[mussarela, mussarela]), 'mm-10', 1) <> 'invalid_flavors'
    or pg_temp.pedir(('[{"product_id":"' || calabresa || '","quantity":1,"flavor_ids":"x"}]')::jsonb, 'mm-11', 1) <> 'invalid_flavors'
    or pg_temp.pedir(('[{"product_id":"' || calabresa || '","quantity":1,"flavor_ids":["x"]}]')::jsonb, 'mm-12', 1) <> 'invalid_flavors' then fails := fails || 'lista inválida'::text; end if;
  total := total + 1; if pg_temp.pedir(pg_temp.item(media, array[calabresa]), 'mm-13', 1) <> 'half_not_allowed' then fails := fails || 'categoria sem meio a meio'::text; end if;

  -- adicional (borda): vale o do primeiro sabor, uma vez por pizza, preço cheio
  itens := pg_temp.item(calabresa, array[portuguesa], array[catupiry], 2); -- média 45,00 + 8, duas
  total := total + 1; if pg_temp.pedir(itens, 'mm-14', 106.00) <> 'ok' then fails := fails || 'borda'::text; end if;
  total := total + 1; if pg_temp.pedir(pg_temp.item(calabresa, array[mussarela], array[bacon]), 'mm-15', 45.51) <> 'addon_not_linked_to_product' then fails := fails || 'adicional só do outro sabor'::text; end if;

  -- item comum com lista vazia segue igual
  total := total + 1; if pg_temp.pedir(pg_temp.item(calabresa, '{}'::uuid[]), 'mm-16', 40.00) <> 'ok' then fails := fails || 'item comum recusado'::text; end if;
  -- em comando separado: o mesmo comando não enxergaria a linha que a função acabou de gravar
  total := total + 1; if not exists (select 1 from public.order_items i join public.orders ord on ord.id = i.order_id
      where ord.idempotency_key = 'mm-16' and i.product_name = 'Calabresa' and i.flavor_ids is null) then fails := fails || 'item comum'::text; end if;

  -- cotação e pedido: o total da tela fecha o pedido (média, 3 sabores, borda em dobro, maior valor)
  total := total + 1; if pg_temp.fechar(pg_temp.item(calabresa, array[mussarela]), 'cot-1', 42.51) <> 'ok' then fails := fails || ('cotação média: ' || pg_temp.fechar(pg_temp.item(calabresa, array[mussarela]), 'cot-1b', 42.51)); end if;
  total := total + 1; if pg_temp.fechar(pg_temp.item(calabresa, array[mussarela, portuguesa]), 'cot-2', 45.00) <> 'ok' then fails := fails || 'cotação três sabores'::text; end if;
  total := total + 1; if pg_temp.fechar(pg_temp.item(calabresa, array[portuguesa], array[catupiry], 2), 'cot-3', 106.00) <> 'ok' then fails := fails || 'cotação borda x2'::text; end if;
  update public.category_half_rules set price_rule = 'highest' where category_id = g;
  total := total + 1; if pg_temp.fechar(pg_temp.item(calabresa, array[mussarela]), 'cot-4', 45.01) <> 'ok' then fails := fails || 'cotação maior valor'::text; end if;

  -- cupom percentual: 10% de 45,01 = 4,50
  insert into public.coupons (restaurant_id, code, discount_type, discount_value) values (r_a, 'DEZ', 'percent', 10);
  total := total + 1; if pg_temp.fechar(pg_temp.item(calabresa, array[mussarela]), 'cot-5', 40.51, '{"p_coupon_code":"DEZ"}') <> 'ok' then fails := fails || 'cotação com cupom'::text; end if;
  -- promoção percentual
  insert into public.promotions (restaurant_id, name, discount_type, discount_value) values (r_a, 'Semana', 'percent', 20);
  total := total + 1; if pg_temp.fechar(pg_temp.item(calabresa, array[mussarela]), 'cot-6', 36.01) <> 'ok' then fails := fails || 'cotação com promoção'::text; end if;
  delete from public.promotions where restaurant_id = r_a;

  -- entrega: pedido mínimo e frete grátis no limite valem sobre o preço do meio a meio
  update public.restaurants set service_delivery = true, delivery_fee = 5, minimum_order_value = 45.01, free_delivery_threshold = 45.02 where id = r_a;
  itens := pg_temp.item(calabresa, array[mussarela]);
  dest := '{"p_fulfillment_type":"delivery","p_delivery_zip":"01001000","p_delivery_street":"Rua Um","p_delivery_number":"1","p_delivery_neighborhood":"Centro","p_delivery_city":"Cidade","p_delivery_state":"SP"}';
  total := total + 1; if pg_temp.fechar(itens, 'cot-7', 50.01, dest) <> 'ok' then fails := fails || 'entrega no pedido mínimo'::text; end if;
  update public.restaurants set free_delivery_threshold = 45.01 where id = r_a;
  total := total + 1; if pg_temp.fechar(itens, 'cot-8', 45.01, dest) <> 'ok' then fails := fails || 'frete grátis no limite'::text; end if;
  update public.restaurants set minimum_order_value = 45.02 where id = r_a;
  total := total + 1; if pg_temp.fechar(itens, 'cot-9', 45.01, dest) not like 'below_minimum_order%' then fails := fails || 'um centavo abaixo do mínimo'::text; end if;
  update public.restaurants set minimum_order_value = 0 where id = r_a;

  -- a cotação recusa os mesmos sabores que o pedido recusa
  total := total + 1; if pg_temp.recusa(format('select pg_temp.cotar(%L)', pg_temp.pedido(pg_temp.item(calabresa, array[pausada]), 'x'))) <> 'flavor_unavailable' then fails := fails || 'cotação: pausado'::text; end if;
  total := total + 1; if pg_temp.recusa(format('select pg_temp.cotar(%L)', pg_temp.pedido(pg_temp.item(calabresa, array[media]), 'x'))) <> 'flavor_category_mismatch' then fails := fails || 'cotação: outra categoria'::text; end if;
  total := total + 1; if pg_temp.recusa(format('select pg_temp.cotar(%L)', pg_temp.pedido(pg_temp.item(calabresa, array[de_fora]), 'x'))) <> 'flavor_not_found' then fails := fails || 'cotação: outra loja'::text; end if;

  if fails = '{}' then raise exception 'RESULTADO: OK | % verificacoes', total;
  else raise exception 'RESULTADO: FALHOU (%) | %: %', array_length(fails, 1), total, array_to_string(fails, '; ');
  end if;
end $$;
