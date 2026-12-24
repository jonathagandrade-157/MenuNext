-- MenuNext — JON-231: retirada no checkout (pendente 20261225000000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".

do $$
declare
  u_owner uuid := gen_random_uuid();
  r_a uuid; r_b uuid; r_c uuid; cat_a uuid; prod_a uuid; cat_b uuid; prod_b uuid;
  o1 uuid; o2 uuid; rec record; n bigint;
  items_a jsonb; items_b jsonb;
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_owner, 'owner@rt.test', jsonb_build_object('name','Dona R','phone','11999995511','document','98765432100'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id = u_owner;
  -- A: só retirada. B: só entrega. C: retirada ligada, mas ainda não publicada.
  insert into public.restaurants (name, slug) values ('Retirada A', 'rt-loja-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Entrega B', 'rt-loja-b') returning id into r_b;
  insert into public.restaurants (name, slug) values ('Rascunho C', 'rt-loja-c') returning id into r_c;
  insert into public.restaurant_members (restaurant_id, user_id, role) values
    (r_a, u_owner, 'OWNER'), (r_b, u_owner, 'OWNER'), (r_c, u_owner, 'OWNER');
  update public.restaurants set onboarding_completed = true, status = 'active', service_delivery = false,
         service_pickup = true, minimum_order_value = 100, delivery_fee = 9, free_delivery_threshold = 500,
         address_street = 'Rua das Amostras', address_number = '100', address_complement = 'Loja 2',
         address_neighborhood = 'Centro', address_city = 'Cidade Teste', address_state = 'SP', address_zip = '01001000'
   where id = r_a;
  update public.restaurants set onboarding_completed = true, status = 'active', service_delivery = true,
         service_pickup = false, minimum_order_value = 100, delivery_fee = 9,
         address_street = 'Rua Interna', address_number = '1', address_city = 'Cidade Teste' where id = r_b;
  update public.restaurants set service_pickup = true, address_street = 'Rua Rascunho' where id = r_c;
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order)
    select r, d, '00:00', '00:00', 1 from unnest(array[r_a, r_b]) r, generate_series(0, 6) d;
  insert into public.categories (restaurant_id, name, display_order) values (r_a, 'cat', 1) returning id into cat_a;
  insert into public.categories (restaurant_id, name, display_order) values (r_b, 'cat', 1) returning id into cat_b;
  insert into public.products (restaurant_id, name, price, category_id, display_order)
    values (r_a, 'prato', 40, cat_a, 1) returning id into prod_a;
  insert into public.products (restaurant_id, name, price, category_id, display_order)
    values (r_b, 'prato', 40, cat_b, 1) returning id into prod_b;
  items_a := jsonb_build_array(jsonb_build_object('product_id', prod_a, 'quantity', 2));
  items_b := jsonb_build_array(jsonb_build_object('product_id', prod_b, 'quantity', 2));

  -- ---------- endereço para retirada ----------
  total := total + 1;  -- só o servidor do app executa
  if has_function_privilege('anon', 'public.get_public_pickup_address(text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.get_public_pickup_address(text)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.get_public_pickup_address(text)', 'EXECUTE') then
    fails := fails || 'permissao do endereco'::text;
  end if;
  total := total + 1;
  select * into rec from public.get_public_pickup_address('rt-loja-a');
  if rec.address_street is distinct from 'Rua das Amostras' or rec.address_number is distinct from '100'
     or rec.address_complement is distinct from 'Loja 2' or rec.address_neighborhood is distinct from 'Centro'
     or rec.address_city is distinct from 'Cidade Teste' or rec.address_state is distinct from 'SP'
     or rec.address_zip is distinct from '01001000' then
    fails := fails || format('endereco: %s', rec);
  end if;
  total := total + 1;  -- loja sem retirada não expõe o endereço
  select count(*) into n from public.get_public_pickup_address('rt-loja-b');
  if n <> 0 then fails := fails || 'endereco de loja sem retirada'::text; end if;
  total := total + 1;  -- loja não publicada também não
  select count(*) into n from public.get_public_pickup_address('rt-loja-c');
  if n <> 0 then fails := fails || 'endereco de loja nao publicada'::text; end if;

  -- ---------- pedido para retirada (regra do servidor, a tela segue) ----------
  total := total + 1;  -- loja sem entrega vende por retirada, abaixo do mínimo de entrega, sem taxa nem endereço
  select public_id into o1 from public.create_order('rt-loja-a', 'Ana', '11999990001', 'pickup', 'pix', items_a, 'rt-1',
    '01001000', 'Rua Forjada', '9', null, 'Centro', 'Cidade', 'SP');
  select * into rec from public.orders where public_id = o1;
  if rec.fulfillment_type <> 'pickup' or rec.subtotal <> 80 or rec.delivery_fee <> 0 or rec.total <> 80
     or rec.delivery_street is not null or rec.delivery_zip is not null or rec.delivery_neighborhood is not null then
    fails := fails || format('pedido de retirada: %s %s %s %s', rec.fulfillment_type, rec.delivery_fee, rec.total, rec.delivery_street);
  end if;
  total := total + 1;  -- reenvio do mesmo pedido não duplica
  select public_id into o2 from public.create_order('rt-loja-a', 'Ana', '11999990001', 'pickup', 'pix', items_a, 'rt-1');
  select count(*) into n from public.orders where restaurant_id = r_a;
  if o2 is distinct from o1 or n <> 1 then fails := fails || format('reenvio: %s pedidos', n); end if;
  total := total + 1;  -- entrega forçada numa loja sem entrega
  begin
    perform public.create_order('rt-loja-a', 'Ana', '11999990001', 'delivery', 'pix', items_a, 'rt-2',
      '01001000', 'Rua', '9', null, 'Centro', 'Cidade', 'SP');
    fails := fails || 'aceitou entrega em loja sem entrega'::text;
  exception when others then if sqlerrm <> 'delivery_not_available' then fails := fails || sqlerrm; end if; end;
  total := total + 1;  -- retirada forçada numa loja sem retirada
  begin
    perform public.create_order('rt-loja-b', 'Bia', '11999990002', 'pickup', 'pix', items_b, 'rt-3');
    fails := fails || 'aceitou retirada em loja sem retirada'::text;
  exception when others then if sqlerrm <> 'pickup_not_available' then fails := fails || sqlerrm; end if; end;
  total := total + 1;  -- o mínimo continua valendo para entrega
  begin
    perform public.create_order('rt-loja-b', 'Bia', '11999990002', 'delivery', 'pix', items_b, 'rt-4',
      '01001000', 'Rua', '9', null, 'Centro', 'Cidade', 'SP');
    fails := fails || 'entrega abaixo do minimo'::text;
  exception when others then if sqlerrm <> 'below_minimum_order' then fails := fails || sqlerrm; end if; end;

  if cardinality(fails) = 0 then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  end if;
  raise exception 'RESULTADO: FALHOU (%) | % verificacoes | %', cardinality(fails), total, array_to_string(fails, ' ## ');
end $$;
