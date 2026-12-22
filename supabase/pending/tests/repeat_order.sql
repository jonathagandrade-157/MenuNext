-- MenuNext — JON-202: leitura do pedido para repetir (pendente 20261222010000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.

do $$
declare
  r_a uuid; r_b uuid; cat uuid; prod uuid; grp uuid; add_a uuid; o_a uuid; v_item uuid; v_pub uuid;
  got jsonb; n bigint;
  fails text[] := '{}'; total int := 0;
begin
  insert into public.restaurants (name, slug) values ('Repetir A', 'rp-loja-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Repetir B', 'rp-loja-b') returning id into r_b;
  insert into public.categories (restaurant_id, name, display_order) values (r_a, 'c', 1) returning id into cat;
  insert into public.products (restaurant_id, name, price, category_id, display_order) values (r_a, 'p', 10, cat, 1) returning id into prod;
  insert into public.addon_groups (restaurant_id, name, display_order) values (r_a, 'g', 1) returning id into grp;
  insert into public.addons (restaurant_id, addon_group_id, name, price, display_order) values (r_a, grp, 'a', 2, 1) returning id into add_a;
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key)
    values (r_a, 1, 'Nome Privado', '11999994499', 'pickup', 'cash', 24, 24, 'rp-1') returning id, public_id into o_a, v_pub;
  insert into public.order_items (restaurant_id, order_id, product_id, product_name, unit_price, quantity, observation, subtotal)
    values (r_a, o_a, prod, 'p', 10, 2, 'sem sal', 24) returning id into v_item;
  insert into public.order_item_addons (restaurant_id, order_item_id, addon_id, addon_name, unit_price, subtotal)
    values (r_a, v_item, add_a, 'a', 2, 4);

  set local role service_role;
  select items into got from public.get_public_order_repeat('rp-loja-a', v_pub);
  total := total + 1;
  if got->0->>'product_id' <> prod::text or got->0->'addons'->0->>'addon_id' <> add_a::text or (got->0->>'quantity')::int <> 2
     or got->0->>'observation' <> 'sem sal' then
    fails := fails || format('itens errados: %s', got);
  end if;
  total := total + 1;
  if got::text ilike '%Nome Privado%' or got::text like '%11999994499%' then fails := fails || 'vazou dado pessoal'::text; end if;
  total := total + 1;
  select count(*) into n from public.get_public_order_repeat('rp-loja-b', v_pub);
  if n <> 0 then fails := fails || 'pedido lido pelo slug de outra loja'::text; end if;
  reset role;

  set local role anon;
  total := total + 1;
  begin
    perform public.get_public_order_repeat('rp-loja-a', v_pub);
    fails := fails || 'anon chamou direto'::text;
  exception when insufficient_privilege then null;
  end;
  reset role;

  if cardinality(fails) = 0 then raise exception 'RESULTADO: OK | % verificacoes', total; end if;
  raise exception 'RESULTADO: FALHOU (%) | % verificacoes | %', cardinality(fails), total, array_to_string(fails, ' ## ');
end $$;
