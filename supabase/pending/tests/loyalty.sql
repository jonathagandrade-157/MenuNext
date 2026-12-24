-- MenuNext — JON-207: fidelidade (pendente 20261222040000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".

do $$
declare
  u_owner_a uuid := gen_random_uuid();
  u_staff_a uuid := gen_random_uuid();
  u_owner_b uuid := gen_random_uuid();
  r_a uuid; r_b uuid; cat_a uuid; prod_a uuid; cat_b uuid; prod_b uuid;
  items_a jsonb; items_b jsonb;
  tok text := gen_random_uuid()::text;
  other text := gen_random_uuid()::text;
  o uuid; o_reward uuid; rec record; n bigint; i int;
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_owner_a, 'owner-a@lo.test', jsonb_build_object('name','Dona A','phone','11999995601','document','98765432100')),
    (u_staff_a, 'staff-a@lo.test', jsonb_build_object('name','Equipe A','phone','11999995602','document','13579246828')),
    (u_owner_b, 'owner-b@lo.test', jsonb_build_object('name','Dono B','phone','11999995603','document','11144477735'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id in (u_owner_a, u_owner_b);
  insert into public.restaurants (name, slug) values ('Fiel A', 'lo-loja-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Fiel B', 'lo-loja-b') returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values
    (r_a, u_owner_a, 'OWNER'), (r_a, u_staff_a, 'STAFF'), (r_b, u_owner_b, 'OWNER');
  update public.restaurants set onboarding_completed = true, status = 'active', service_pickup = true where id in (r_a, r_b);
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order)
    select r, d, '00:00', '00:00', 1 from unnest(array[r_a, r_b]) r, generate_series(0, 6) d;
  insert into public.categories (restaurant_id, name, display_order) values (r_a, 'cat', 1) returning id into cat_a;
  insert into public.categories (restaurant_id, name, display_order) values (r_b, 'cat', 1) returning id into cat_b;
  insert into public.products (restaurant_id, name, price, category_id, display_order) values (r_a, 'prato', 40, cat_a, 1) returning id into prod_a;
  insert into public.products (restaurant_id, name, price, category_id, display_order) values (r_b, 'prato', 40, cat_b, 1) returning id into prod_b;
  items_a := jsonb_build_array(jsonb_build_object('product_id', prod_a, 'quantity', 1));
  items_b := jsonb_build_array(jsonb_build_object('product_id', prod_b, 'quantity', 1));

  total := total + 1;  -- desligada por padrão
  if exists (select 1 from public.get_public_loyalty('lo-loja-a', tok)) then fails := fails || 'ligada sem configurar'::text; end if;
  select public_id into o from public.create_loyalty_order(tok, false, 'lo-loja-a', 'x', '11999990000', 'pickup', 'pix', items_a, 'lo-off');
  total := total + 1;
  if (select loyalty_card_id from public.orders where public_id = o) is not null then fails := fails || 'vinculou desligada'::text; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  total := total + 1;
  begin perform public.set_loyalty_settings(true, 2, 15, 0); fails := fails || 'STAFF configurou'::text;
  exception when others then if sqlerrm <> 'not_authorized' then fails := fails || sqlerrm; end if; end;
  total := total + 1;
  begin perform count(*) from public.loyalty_cards; fails := fails || 'leitura de cartoes'::text;
  exception when insufficient_privilege then null; end;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.set_loyalty_settings(true, 2, 15, 0);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_b, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.set_loyalty_settings(true, 2, 15, 0);
  reset role;
  perform set_config('request.jwt.claims', '', true);

  total := total + 1;
  if has_function_privilege('anon', 'public.get_public_loyalty(text,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.create_loyalty_order(text,boolean,text,text,text,text,text,jsonb,text,text,text,text,text,text,text,text,text,numeric,text,numeric,text)', 'EXECUTE') then
    fails := fails || 'funcao de fidelidade aberta ao publico'::text;
  end if;

  -- selo só em pedido concluído
  for i in 1..2 loop
    select public_id into o from public.create_loyalty_order(tok, false, 'lo-loja-a', 'x', '11999990000', 'pickup', 'pix', items_a, 'lo-' || i);
  end loop;
  total := total + 1;
  select * into rec from public.get_public_loyalty('lo-loja-a', tok);
  if rec.stamps <> 0 or rec.available <> 0 then fails := fails || 'selo antes de concluir'::text; end if;
  total := total + 1;  -- não resgata sem benefício
  begin
    perform public.create_loyalty_order(tok, true, 'lo-loja-a', 'x', '11999990000', 'pickup', 'pix', items_a, 'lo-cedo');
    fails := fails || 'resgatou sem selos'::text;
  exception when others then if sqlerrm <> 'loyalty_unavailable' then fails := fails || sqlerrm; end if; end;
  update public.orders set status = 'picked_up' where restaurant_id = r_a and idempotency_key in ('lo-1', 'lo-2');
  total := total + 1;
  select * into rec from public.get_public_loyalty('lo-loja-a', tok);
  if rec.stamps <> 2 or rec.available <> 1 then fails := fails || format('selos: %s/%s', rec.stamps, rec.available); end if;

  total := total + 1;  -- terceiro com o telefone (sem o código) não vê nem usa nada
  select * into rec from public.get_public_loyalty('lo-loja-a', other);
  if rec.stamps <> 0 or rec.available <> 0 then fails := fails || 'outro codigo viu saldo'::text; end if;
  total := total + 1;
  begin
    perform public.create_loyalty_order(other, true, 'lo-loja-a', 'x', '11999990000', 'pickup', 'pix', items_a, 'lo-terceiro');
    fails := fails || 'terceiro resgatou'::text;
  exception when others then if sqlerrm <> 'loyalty_unavailable' then fails := fails || sqlerrm; end if; end;
  total := total + 1;  -- não cruza lojas
  select * into rec from public.get_public_loyalty('lo-loja-b', tok);
  if rec.stamps <> 0 or rec.available <> 0 then fails := fails || 'saldo cruzou lojas'::text; end if;
  total := total + 1;
  begin
    perform public.create_loyalty_order(tok, true, 'lo-loja-b', 'x', '11999990000', 'pickup', 'pix', items_b, 'lo-outra-loja');
    fails := fails || 'resgatou em outra loja'::text;
  exception when others then if sqlerrm <> 'loyalty_unavailable' then fails := fails || sqlerrm; end if; end;

  -- resgate: desconto no total, uma vez só
  select public_id into o_reward from public.create_loyalty_order(tok, true, 'lo-loja-a', 'x', '11999990000', 'pickup', 'pix', items_a, 'lo-premio');
  total := total + 1;
  select * into rec from public.orders where public_id = o_reward;
  if rec.loyalty_discount <> 15 or rec.discount_amount <> 15 or rec.total <> 25 then
    fails := fails || format('desconto: %s/%s/%s', rec.loyalty_discount, rec.discount_amount, rec.total);
  end if;
  total := total + 1;
  if public.get_public_order_loyalty('lo-loja-a', o_reward) <> 15 then fails := fails || 'leitura do desconto'::text; end if;
  total := total + 1;
  begin
    perform public.create_loyalty_order(tok, true, 'lo-loja-a', 'x', '11999990000', 'pickup', 'pix', items_a, 'lo-dobro');
    fails := fails || 'resgatou duas vezes'::text;
  exception when others then if sqlerrm <> 'loyalty_unavailable' then fails := fails || sqlerrm; end if; end;
  total := total + 1;  -- repetir a mesma tentativa não desconta de novo
  perform public.create_loyalty_order(tok, true, 'lo-loja-a', 'x', '11999990000', 'pickup', 'pix', items_a, 'lo-premio');
  select count(*) into n from public.orders where restaurant_id = r_a and loyalty_discount > 0;
  if n <> 1 then fails := fails || 'repeticao duplicou'::text; end if;

  -- cancelar o pedido do benefício devolve o benefício
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.cancel_order((select id from public.orders where public_id = o_reward), 'cliente desistiu');
  reset role;
  perform set_config('request.jwt.claims', '', true);
  total := total + 1;
  select * into rec from public.get_public_loyalty('lo-loja-a', tok);
  if rec.available <> 1 then fails := fails || 'cancelamento nao devolveu'::text; end if;
  total := total + 1;  -- pedido concluído que vira cancelado perde o selo
  update public.orders set status = 'cancelled' where restaurant_id = r_a and idempotency_key = 'lo-1';
  select * into rec from public.get_public_loyalty('lo-loja-a', tok);
  if rec.stamps <> 1 or rec.available <> 0 then fails := fails || format('cancelado manteve selo: %s', rec.stamps); end if;

  total := total + 1;  -- campos só pelo caminho oficial
  begin
    insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method,
                               subtotal, discount_amount, loyalty_discount, total, idempotency_key)
      values (r_a, 9999, 'x', '11999990000', 'pickup', 'pix', 40, 10, 10, 30, 'lo-direto');
    fails := fails || 'gravou desconto direto'::text;
  exception when others then if sqlerrm <> 'loyalty_only_via_rpc' then fails := fails || sqlerrm; end if; end;

  if cardinality(fails) = 0 then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  end if;
  raise exception 'RESULTADO: FALHOU (%) | % verificacoes | %', cardinality(fails), total, array_to_string(fails, ' ## ');
end $$;
