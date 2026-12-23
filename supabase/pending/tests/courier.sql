-- MenuNext — JON-209: entregador por link (pendente 20261223000000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".

do $$
declare
  u_owner_a uuid := gen_random_uuid();
  u_staff_a uuid := gen_random_uuid();
  u_owner_b uuid := gen_random_uuid();
  r_a uuid; r_b uuid; o1 uuid; o2 uuid; o3 uuid; o_pick uuid; o_b uuid;
  t_ana uuid; t_beto uuid; t_again uuid; t_b uuid; n bigint; st text;
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_owner_a, 'owner-a@co.test', jsonb_build_object('name','Dona A','phone','11999995801','document','98765432100')),
    (u_staff_a, 'staff-a@co.test', jsonb_build_object('name','Equipe A','phone','11999995802','document','13579246828')),
    (u_owner_b, 'owner-b@co.test', jsonb_build_object('name','Dono B','phone','11999995803','document','11144477735'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id in (u_owner_a, u_owner_b);
  insert into public.restaurants (name, slug) values ('Moto A', 'co-loja-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Moto B', 'co-loja-b') returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values
    (r_a, u_owner_a, 'OWNER'), (r_a, u_staff_a, 'STAFF'), (r_b, u_owner_b, 'OWNER');
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key, status,
                             delivery_zip, delivery_street, delivery_number, delivery_neighborhood, delivery_city, delivery_state)
    values (r_a, 1, 'Cliente 1', '11999990001', 'delivery', 'pix', 30, 30, 'co-1', 'ready', '01000000', 'Rua A', '1', 'Centro', 'SP', 'SP') returning id into o1;
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key, status,
                             delivery_zip, delivery_street, delivery_number, delivery_neighborhood, delivery_city, delivery_state)
    values (r_a, 2, 'Cliente 2', '11999990002', 'delivery', 'pix', 30, 30, 'co-2', 'preparing', '01000000', 'Rua B', '2', 'Centro', 'SP', 'SP') returning id into o2;
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key, status,
                             delivery_zip, delivery_street, delivery_number, delivery_neighborhood, delivery_city, delivery_state)
    values (r_a, 3, 'Cliente 3', '11999990003', 'delivery', 'pix', 30, 30, 'co-3', 'ready', '01000000', 'Rua C', '3', 'Centro', 'SP', 'SP') returning id into o3;
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key, status)
    values (r_a, 4, 'Cliente 4', '11999990004', 'pickup', 'pix', 30, 30, 'co-4', 'ready') returning id into o_pick;
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key, status,
                             delivery_zip, delivery_street, delivery_number, delivery_neighborhood, delivery_city, delivery_state)
    values (r_b, 1, 'Cliente B', '11999990005', 'delivery', 'pix', 30, 30, 'co-b', 'ready', '01000000', 'Rua Z', '9', 'Centro', 'SP', 'SP') returning id into o_b;

  -- quem pode atribuir
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_b, 'role', 'authenticated')::text, true);
  set local role authenticated;
  total := total + 1;
  begin perform public.assign_courier(o1, 'Intruso'); fails := fails || 'outra loja atribuiu'::text;
  exception when others then if sqlerrm <> 'not_authorized' then fails := fails || sqlerrm; end if; end;
  t_b := public.assign_courier(o_b, 'Ana');
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  t_ana := public.assign_courier(o1, '  Ana  ');
  t_again := public.assign_courier(o2, 'ana');
  t_beto := public.assign_courier(o3, 'Beto');
  total := total + 1;
  if t_ana is null or t_again <> t_ana or t_beto = t_ana or t_b = t_ana then fails := fails || 'links errados'::text; end if;
  total := total + 1;
  begin perform public.assign_courier(o_pick, 'Ana'); fails := fails || 'atribuiu retirada'::text;
  exception when others then if sqlerrm <> 'courier_not_allowed' then fails := fails || sqlerrm; end if; end;
  total := total + 1;
  begin insert into public.courier_runs (restaurant_id, courier_name) values (r_a, 'x'); fails := fails || 'gravou link direto'::text;
  exception when insufficient_privilege then null; end;
  total := total + 1;  -- membro só enxerga os links da própria loja
  select count(*) into n from public.courier_runs;
  if n <> 2 then fails := fails || format('links visiveis: %s', n); end if;
  reset role;
  perform set_config('request.jwt.claims', '', true);

  total := total + 1;
  if has_function_privilege('anon', 'public.get_courier_deliveries(uuid)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.get_courier_deliveries(uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.courier_advance(uuid,uuid,text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.assign_courier(uuid,text)', 'EXECUTE')
     or has_table_privilege('anon', 'public.courier_runs', 'SELECT') then
    fails := fails || 'funcao do entregador aberta'::text;
  end if;

  -- o que o link vê
  total := total + 1;
  select string_agg(order_number::text, ',' order by order_number) into st from public.get_courier_deliveries(t_ana);
  if st is distinct from '1,2' then fails := fails || format('Ana ve %s', st); end if;
  total := total + 1;
  select count(*) into n from public.get_courier_deliveries(gen_random_uuid());
  if n <> 0 then fails := fails || 'codigo inventado viu algo'::text; end if;

  -- o que o link faz
  total := total + 1;
  begin perform public.courier_advance(t_ana, o3, 'ready'); fails := fails || 'avancou de outro entregador'::text;
  exception when others then if sqlerrm <> 'courier_link_closed' then fails := fails || sqlerrm; end if; end;
  total := total + 1;
  begin perform public.courier_advance(t_ana, o_b, 'ready'); fails := fails || 'avancou de outra loja'::text;
  exception when others then if sqlerrm <> 'courier_link_closed' then fails := fails || sqlerrm; end if; end;
  total := total + 1;  -- não faz etapa de cozinha
  begin perform public.courier_advance(t_ana, o2, 'preparing'); fails := fails || 'entregador marcou pronto'::text;
  exception when others then if sqlerrm <> 'invalid_transition' then fails := fails || sqlerrm; end if; end;
  total := total + 1;
  if public.courier_advance(t_ana, o1, 'ready') <> 'out_for_delivery' then fails := fails || 'nao saiu'::text; end if;
  total := total + 1;  -- segundo clique com a tela velha não pula para entregue
  begin perform public.courier_advance(t_ana, o1, 'ready'); fails := fails || 'pulou status'::text;
  exception when others then if sqlerrm <> 'status_conflict' then fails := fails || sqlerrm; end if; end;
  total := total + 1;
  perform public.courier_advance(t_ana, o1, 'out_for_delivery');
  select status into st from public.orders where id = o1 and delivered_at is not null and out_for_delivery_at is not null;
  select count(*) into n from public.order_status_history where order_id = o1;
  if st is distinct from 'delivered' or n <> 2 then fails := fails || format('entrega: %s, historico %s', st, n); end if;
  total := total + 1;  -- entregue some do link
  select string_agg(order_number::text, ',') into st from public.get_courier_deliveries(t_ana);
  if st is distinct from '2' then fails := fails || format('depois de entregar: %s', st); end if;

  total := total + 1;  -- sem nada em aberto, o link morre e não volta
  update public.orders set status = 'cancelled' where id = o2;
  select count(*) into n from public.get_courier_deliveries(t_ana);
  if n <> 0 then fails := fails || 'link vivo sem entregas'::text; end if;
  update public.orders set status = 'ready' where id = o2;
  total := total + 1;
  update public.orders set courier_run_id = null, courier_name = null where id = o2;
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  t_again := public.assign_courier(o2, 'Ana');
  if t_again = t_ana then fails := fails || 'link encerrado reaproveitado'::text; end if;

  total := total + 1;  -- tirar o entregador tira do link
  perform public.assign_courier(o2, '');
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select count(*) into n from public.get_courier_deliveries(t_again);
  if n <> 0 then fails := fails || 'link vivo depois de tirar'::text; end if;

  total := total + 1;  -- 24 h sem nova atribuição expira
  update public.courier_runs set last_assigned_at = now() - interval '25 hours' where token = t_beto;
  select count(*) into n from public.get_courier_deliveries(t_beto);
  if n <> 0 then fails := fails || 'link velho vivo'::text; end if;

  if cardinality(fails) = 0 then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  end if;
  raise exception 'RESULTADO: FALHOU (%) | % verificacoes | %', cardinality(fails), total, array_to_string(fails, ' ## ');
end $$;
