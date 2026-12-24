-- MenuNext — JON-213: totem sobre o pedido na mesa (pendente 20261223030000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".

do $$
declare
  u_owner_a uuid := gen_random_uuid();
  u_staff_a uuid := gen_random_uuid();
  u_owner_b uuid := gen_random_uuid();
  r_a uuid; r_b uuid; cat_a uuid; prod_a uuid;
  totem public.restaurant_tables; mesa public.restaurant_tables;
  items jsonb; n bigint; i int; bill1 uuid; bill2 uuid; o1 uuid; st text;
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_owner_a, 'owner-a@tt.test', jsonb_build_object('name','Dona A','phone','11999996101','document','98765432100')),
    (u_staff_a, 'staff-a@tt.test', jsonb_build_object('name','Equipe A','phone','11999996102','document','13579246828')),
    (u_owner_b, 'owner-b@tt.test', jsonb_build_object('name','Dono B','phone','11999996103','document','11144477735'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id in (u_owner_a, u_owner_b);
  insert into public.restaurants (name, slug) values ('Totem A', 'tt-loja-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Totem B', 'tt-loja-b') returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values
    (r_a, u_owner_a, 'OWNER'), (r_a, u_staff_a, 'STAFF'), (r_b, u_owner_b, 'OWNER');
  update public.restaurants set onboarding_completed = true, status = 'active' where id = r_a;
  delete from public.business_hours where restaurant_id = r_a;
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order)
    select r_a, d, '00:00', '00:00', 1 from generate_series(0, 6) d;
  insert into public.categories (restaurant_id, name, display_order) values (r_a, 'cat', 1) returning id into cat_a;
  insert into public.products (restaurant_id, name, price, category_id, display_order) values (r_a, 'prato', 20, cat_a, 1) returning id into prod_a;
  items := jsonb_build_array(jsonb_build_object('product_id', prod_a, 'quantity', 1));

  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  totem := public.table_create('Totem');
  mesa := public.table_create('1');
  reset role;

  total := total + 1;  -- desligado por padrão
  if totem.is_kiosk or exists (select 1 from public.get_public_kiosk('tt-loja-a', totem.code)) then fails := fails || 'nasceu ligado'::text; end if;

  total := total + 1;  -- equipe e outra loja não ligam
  foreach st in array array[u_staff_a::text, u_owner_b::text] loop
    perform set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated')::text, true);
    set local role authenticated;
    begin perform public.table_set_kiosk(totem.id, true); fails := fails || 'quem nao e dono ligou'::text;
    exception when others then if sqlerrm <> 'not_authorized' then fails := fails || sqlerrm; end if; end;
    reset role;
  end loop;

  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.table_set_kiosk(totem.id, true);
  reset role;
  perform set_config('request.jwt.claims', '', true);

  total := total + 1;
  if (select label from public.get_public_kiosk('tt-loja-a', totem.code)) is distinct from 'Totem'
     or exists (select 1 from public.get_public_kiosk('tt-loja-a', mesa.code))
     or exists (select 1 from public.get_public_kiosk('tt-loja-b', totem.code)) then
    fails := fails || 'leitura do totem'::text;
  end if;
  total := total + 1;
  if has_function_privilege('anon', 'public.get_public_kiosk(text,uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.table_set_kiosk(uuid,boolean)', 'EXECUTE') then
    fails := fails || 'anon executa'::text;
  end if;

  total := total + 1;  -- cada pedido do totem tem a sua conta
  for i in 1..5 loop
    perform public.create_table_order('tt-loja-a', totem.code, 'Cliente ' || i, items, 'tt-k' || i, null);
  end loop;
  select count(distinct table_bill_id) into n from public.orders where table_id = totem.id;
  if n <> 5 then fails := fails || format('contas do totem: %s', n); end if;

  total := total + 1;  -- mesa comum segue com uma conta e o limite de 3 pendentes
  for i in 1..3 loop
    perform public.create_table_order('tt-loja-a', mesa.code, '', items, 'tt-m' || i, null);
  end loop;
  select count(distinct table_bill_id) into n from public.orders where table_id = mesa.id;
  if n <> 1 then fails := fails || 'mesa comum ganhou varias contas'::text; end if;
  total := total + 1;
  begin perform public.create_table_order('tt-loja-a', mesa.code, '', items, 'tt-m4', null); fails := fails || 'mesa sem limite'::text;
  exception when others then if sqlerrm <> 'table_pending_limit' then fails := fails || sqlerrm; end if; end;

  total := total + 1;  -- totem também tem freio
  for i in 6..20 loop
    perform public.create_table_order('tt-loja-a', totem.code, 'Cliente ' || i, items, 'tt-k' || i, null);
  end loop;
  begin perform public.create_table_order('tt-loja-a', totem.code, 'Demais', items, 'tt-k21', null); fails := fails || 'totem sem limite'::text;
  exception when others then if sqlerrm <> 'table_pending_limit' then fails := fails || sqlerrm; end if; end;

  total := total + 1;  -- fechar a conta de um não mexe na do outro
  select table_bill_id, id into bill1, o1 from public.orders where idempotency_key = 'tt-k1';
  select table_bill_id into bill2 from public.orders where idempotency_key = 'tt-k2';
  update public.orders set status = 'ready' where id = o1;
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.cash_open(0);
  perform public.table_bill_close(bill1, 'pix');
  reset role;
  if (select closed_at from public.table_bills where id = bill1) is null
     or (select closed_at from public.table_bills where id = bill2) is not null
     or (select b.total from public.table_bills b where b.id = bill1) <> 20 then
    fails := fails || 'fechamento por pedido'::text;
  end if;

  total := total + 1;  -- desligando o totem, pedido novo não entra na conta individual de ninguém
  set local role authenticated;
  perform public.table_set_kiosk(totem.id, false);
  reset role;
  perform set_config('request.jwt.claims', '', true);
  update public.orders set status = 'confirmed' where table_id = totem.id and status = 'received';
  perform public.create_table_order('tt-loja-a', totem.code, 'Depois', items, 'tt-n1', null);
  if (select b.single_order from public.table_bills b join public.orders o on o.table_bill_id = b.id where o.idempotency_key = 'tt-n1') then
    fails := fails || 'pedido comum entrou em conta de totem'::text;
  end if;

  if cardinality(fails) = 0 then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  end if;
  raise exception 'RESULTADO: FALHOU (%) | % verificacoes | %', cardinality(fails), total, array_to_string(fails, ' ## ');
end $$;
