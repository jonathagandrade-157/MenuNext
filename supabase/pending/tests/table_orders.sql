-- MenuNext — JON-205: pedido na mesa e conta fechada no caixa (pendente 20261222020000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".

do $$
declare
  u_owner_a uuid := gen_random_uuid();
  u_staff_a uuid := gen_random_uuid();
  u_owner_b uuid := gen_random_uuid();
  r_a uuid; r_b uuid; cat_a uuid; prod_a uuid;
  t1 public.restaurant_tables; t2 public.restaurant_tables;
  bill1 uuid; bill2 uuid; bill1b uuid; o1 uuid; o2 uuid; o3 uuid; o4 uuid; sid uuid; v_code uuid; v_old uuid;
  v_total numeric; rec record; n bigint; i int;
  items text;
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_owner_a, 'owner-a@mesa.test', jsonb_build_object('name','Dona A','phone','11999994401','document','98765432100')),
    (u_staff_a, 'staff-a@mesa.test', jsonb_build_object('name','Equipe A','phone','11999994402','document','13579246828')),
    (u_owner_b, 'owner-b@mesa.test', jsonb_build_object('name','Dono B','phone','11999994403','document','11144477735'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id in (u_owner_a, u_owner_b);
  insert into public.restaurants (name, slug) values ('Mesa A', 'mesa-loja-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Mesa B', 'mesa-loja-b') returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values
    (r_a, u_owner_a, 'OWNER'), (r_a, u_staff_a, 'STAFF'), (r_b, u_owner_b, 'OWNER');
  update public.restaurants set onboarding_completed = true, status = 'active',
         estimated_delivery_min_minutes = 30, estimated_delivery_max_minutes = 50,
         minimum_order_value = 500, service_delivery = true where id in (r_a, r_b);  -- mínimo alto: não vale para mesa
  delete from public.business_hours where restaurant_id in (r_a, r_b);
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order)
    select r, d, '00:00', '00:00', 1 from unnest(array[r_a, r_b]) r, generate_series(0, 6) d;
  insert into public.categories (restaurant_id, name, display_order) values (r_a, 'cat', 1) returning id into cat_a;
  insert into public.products (restaurant_id, name, price, category_id, display_order)
    values (r_a, 'prato', 40, cat_a, 1) returning id into prod_a;
  items := jsonb_build_array(jsonb_build_object('product_id', prod_a, 'quantity', 1))::text;

  -- ---------- cadastro: só o dono ----------
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  total := total + 1;
  begin perform public.table_create('9'); fails := fails || 'STAFF cadastrou mesa'::text;
  exception when others then if sqlerrm <> 'not_authorized' then fails := fails || sqlerrm; end if; end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  t1 := public.table_create(' 1 ');
  t2 := public.table_create('2');
  total := total + 1;
  if t1.label <> '1' then fails := fails || 'nome da mesa nao foi aparado'::text; end if;
  total := total + 1;
  begin perform public.table_create('1'); fails := fails || 'mesa repetida aceita'::text;
  exception when others then if sqlerrm <> 'table_label_taken' then fails := fails || sqlerrm; end if; end;
  total := total + 1;
  begin insert into public.restaurant_tables (restaurant_id, label) values (r_a, 'x'); fails := fails || 'escrita direta em mesas'::text;
  exception when insufficient_privilege then null; end;
  reset role;

  total := total + 1;
  if has_function_privilege('anon', 'public.create_table_order(text,uuid,text,jsonb,text,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.create_table_order(text,uuid,text,jsonb,text,text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.get_public_table(text,uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.table_bill_close(uuid,text)', 'EXECUTE') then
    fails := fails || 'funcao de mesa aberta ao publico'::text;
  end if;

  -- ---------- pedido ----------
  select public_id into o1 from public.create_table_order('mesa-loja-a', t1.code, '', items::jsonb, 'm-1', 'sem cebola');
  select public_id into o2 from public.create_table_order('mesa-loja-a', t2.code, 'Ana', items::jsonb, 'm-2');
  total := total + 1;
  select * into rec from public.orders where public_id = o1;
  if rec.fulfillment_type <> 'dine_in' or rec.payment_method <> 'tab' or rec.table_label <> '1' or rec.total <> 40
     or rec.delivery_fee <> 0 or rec.cash_session_id is not null or rec.customer_name <> 'Mesa 1'
     or rec.promised_max_minutes is not null or rec.observation <> 'sem cebola' then
    fails := fails || format('pedido de mesa errado: %s', row_to_json(rec));
  end if;
  bill1 := rec.table_bill_id;
  select table_bill_id into bill2 from public.orders where public_id = o2;
  total := total + 1;
  if bill1 is null or bill2 is null or bill1 = bill2 then fails := fails || 'duas mesas deveriam ter duas contas'::text; end if;

  total := total + 1;  -- repetir a chave não duplica
  perform public.create_table_order('mesa-loja-a', t1.code, '', items::jsonb, 'm-1');
  select count(*) into n from public.orders where table_bill_id = bill1;
  if n <> 1 then fails := fails || 'idempotencia duplicou'::text; end if;

  for rec in select * from (values
      ('mesa-loja-b', t1.code, 'm-x1', 'table_not_found'),           -- QR de outra loja
      ('mesa-loja-a', gen_random_uuid(), 'm-x2', 'table_not_found')) v(slug, code, key, expected) loop
    total := total + 1;
    begin
      perform public.create_table_order(rec.slug, rec.code, '', items::jsonb, rec.key);
      fails := fails || format('deveria recusar %s', rec.expected);
    exception when others then
      if sqlerrm <> rec.expected then fails := fails || format('erro %s, esperado %s', sqlerrm, rec.expected); end if;
    end;
  end loop;

  total := total + 1;  -- dine_in sem passar pela mesa é recusado mesmo pelo servidor
  begin
    perform public.create_order('mesa-loja-a', 'x', '', 'dine_in', 'tab', items::jsonb, 'm-x3');
    fails := fails || 'dine_in sem mesa aceito'::text;
  exception when others then if sqlerrm <> 'table_not_found' then fails := fails || sqlerrm; end if; end;
  total := total + 1;  -- 'tab' não vale para outros tipos
  begin
    perform public.create_order('mesa-loja-a', 'x', '11999990000', 'delivery', 'tab', items::jsonb, 'm-x4', '01001000', 'r', '1',
                                null, 'b', 'c', 'SP');
    fails := fails || 'tab fora da mesa aceito'::text;
  exception when others then if sqlerrm <> 'invalid_payment_method' then fails := fails || sqlerrm; end if; end;

  total := total + 1;  -- freio: no máximo 3 pedidos esperando confirmação por mesa
  for i in 1..2 loop perform public.create_table_order('mesa-loja-a', t1.code, '', items::jsonb, 'm-f' || i); end loop;
  begin
    perform public.create_table_order('mesa-loja-a', t1.code, '', items::jsonb, 'm-f3');
    fails := fails || '4o pedido pendente aceito'::text;
  exception when others then if sqlerrm <> 'table_pending_limit' then fails := fails || sqlerrm; end if; end;

  -- ---------- fechamento ----------
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  total := total + 1;  -- pedido ainda na cozinha
  begin perform public.table_bill_close(bill1, 'cash'); fails := fails || 'fechou com pedido em aberto'::text;
  exception when others then if sqlerrm <> 'bill_has_open_orders' then fails := fails || sqlerrm; end if; end;

  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  -- cancela um, serve um e deixa um pronto na mesa 1; mesa 2 fica pronta
  select id into o3 from public.orders where idempotency_key = 'm-f1';
  select id into o4 from public.orders where idempotency_key = 'm-f2';
  perform public.cancel_order(o3, 'cliente desistiu');
  for rec in select id from public.orders where idempotency_key in ('m-1', 'm-f2', 'm-2') loop
    perform public.advance_order_status(rec.id, 'received');
    perform public.advance_order_status(rec.id, 'confirmed');
    perform public.advance_order_status(rec.id, 'preparing');
  end loop;
  total := total + 1;
  select (public.advance_order_status(o4, 'ready')).status into rec;
  if rec.status <> 'picked_up' then fails := fails || 'servido deveria ser picked_up'::text; end if;

  total := total + 1;  -- sem caixa aberto
  begin perform public.table_bill_close(bill1, 'cash'); fails := fails || 'fechou sem caixa'::text;
  exception when others then if sqlerrm <> 'cash_not_open' then fails := fails || sqlerrm; end if; end;

  sid := public.cash_open(100);
  total := total + 1;
  begin perform public.table_bill_close(bill1, 'tab'); fails := fails || 'forma invalida aceita'::text;
  exception when others then if sqlerrm <> 'invalid_payment_method' then fails := fails || sqlerrm; end if; end;
  total := total + 1;  -- antes de fechar, nada entrou no caixa
  select * into rec from public.cash_current();
  if rec.total_sales <> 0 then fails := fails || format('venda antes de fechar: %s', rec.total_sales); end if;

  v_total := public.table_bill_close(bill1, 'cash');
  total := total + 1;
  if v_total <> 80 then fails := fails || format('total da conta %s, esperado 80', v_total); end if;
  total := total + 1;
  select * into rec from public.cash_current();
  if rec.total_sales <> 80 or rec.cash_sales <> 80 or rec.orders_count <> 2 or rec.expected_cash <> 180 then
    fails := fails || format('caixa apos fechar: %s', row_to_json(rec));
  end if;
  total := total + 1;  -- segunda vez não soma de novo
  begin perform public.table_bill_close(bill1, 'cash'); fails := fails || 'fechou duas vezes'::text;
  exception when others then if sqlerrm <> 'bill_already_closed' then fails := fails || sqlerrm; end if; end;
  total := total + 1;  -- a outra mesa continua aberta
  select count(*) into n from public.table_bills where id = bill2 and closed_at is null;
  if n <> 1 then fails := fails || 'mesa 2 nao ficou aberta'::text; end if;
  total := total + 1;
  select count(*) into n from public.orders where table_bill_id = bill1 and status = 'picked_up' and payment_method = 'cash';
  if n <> 2 then fails := fails || 'pedidos da conta nao ficaram servidos e com a forma'::text; end if;
  total := total + 1;  -- pedido já pago não é cancelado
  begin perform public.cancel_order(o4, 'x'); fails := fails || 'cancelou pedido de conta fechada'::text;
  exception when others then if sqlerrm <> 'invalid_transition' then fails := fails || sqlerrm; end if; end;
  reset role;

  total := total + 1;  -- pedido depois de fechar abre conta nova
  select public_id into o1 from public.create_table_order('mesa-loja-a', t1.code, '', items::jsonb, 'm-novo');
  select table_bill_id into bill1b from public.orders where public_id = o1;
  if bill1b = bill1 then fails := fails || 'reaproveitou conta fechada'::text; end if;

  -- outra loja não enxerga nem fecha
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_b, 'role', 'authenticated')::text, true);
  set local role authenticated;
  total := total + 1;
  select count(*) into n from public.table_bills where restaurant_id = r_a;
  if n <> 0 then fails := fails || 'outra loja viu contas'::text; end if;
  total := total + 1;
  begin perform public.table_bill_close(bill2, 'cash'); fails := fails || 'outra loja fechou conta'::text;
  exception when others then if sqlerrm <> 'bill_not_found' then fails := fails || sqlerrm; end if; end;
  total := total + 1;
  begin perform public.table_new_code(t1.id); fails := fails || 'outra loja trocou o QR'::text;
  exception when others then if sqlerrm <> 'not_authorized' then fails := fails || sqlerrm; end if; end;
  reset role;

  -- trocar o código e desativar
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_old := t1.code;
  v_code := public.table_new_code(t1.id);
  perform public.table_set_active(t2.id, false);
  reset role;
  total := total + 1;
  select count(*) into n from public.get_public_table('mesa-loja-a', v_old);
  if n <> 0 then fails := fails || 'QR antigo continua valendo'::text; end if;
  total := total + 1;
  begin perform public.create_table_order('mesa-loja-a', t2.code, '', items::jsonb, 'm-off'); fails := fails || 'mesa desativada aceitou'::text;
  exception when others then if sqlerrm <> 'table_not_found' then fails := fails || sqlerrm; end if; end;

  -- fechar o caixa congela o valor da conta
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.cash_close(180, null);
  reset role;
  total := total + 1;
  select * into rec from public.cash_sessions where id = sid;
  if rec.frozen_total_sales <> 80 or rec.expected_cash <> 180 then fails := fails || 'fechamento do caixa divergente'::text; end if;

  if cardinality(fails) = 0 then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  end if;
  raise exception 'RESULTADO: FALHOU (%) | % verificacoes | %', cardinality(fails), total, array_to_string(fails, ' ## ');
end $$;
