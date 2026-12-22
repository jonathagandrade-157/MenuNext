-- MenuNext — JON-208: avaliação de pedido (pendente 20261222050000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".

do $$
declare
  u_owner_a uuid := gen_random_uuid();
  u_staff_a uuid := gen_random_uuid();
  u_owner_b uuid := gen_random_uuid();
  r_a uuid; r_b uuid; pid uuid; pid_counter uuid; n bigint; st text;
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_owner_a, 'owner-a@rv.test', jsonb_build_object('name','Dona A','phone','11999995701','document','98765432100')),
    (u_staff_a, 'staff-a@rv.test', jsonb_build_object('name','Equipe A','phone','11999995702','document','13579246828')),
    (u_owner_b, 'owner-b@rv.test', jsonb_build_object('name','Dono B','phone','11999995703','document','11144477735'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id in (u_owner_a, u_owner_b);
  insert into public.restaurants (name, slug) values ('Nota A', 'rv-loja-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Nota B', 'rv-loja-b') returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values
    (r_a, u_owner_a, 'OWNER'), (r_a, u_staff_a, 'STAFF'), (r_b, u_owner_b, 'OWNER');
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key)
    values (r_a, 1, 'x', '11999990000', 'pickup', 'pix', 40, 40, 'rv-1') returning public_id into pid;

  total := total + 1;  -- ainda não concluído
  if public.get_public_review_state('rv-loja-a', pid) is not null then fails := fails || 'aberto antes de concluir'::text; end if;
  total := total + 1;
  begin perform public.submit_order_review('rv-loja-a', pid, 5, null); fails := fails || 'avaliou aberto'::text;
  exception when others then if sqlerrm <> 'order_not_completed' then fails := fails || sqlerrm; end if; end;
  total := total + 1;  -- cancelado não avalia
  update public.orders set status = 'cancelled' where public_id = pid;
  begin perform public.submit_order_review('rv-loja-a', pid, 5, null); fails := fails || 'avaliou cancelado'::text;
  exception when others then if sqlerrm <> 'order_not_completed' then fails := fails || sqlerrm; end if; end;

  update public.orders set status = 'picked_up' where public_id = pid;
  total := total + 1;  -- identificador de outra loja
  begin perform public.submit_order_review('rv-loja-b', pid, 5, null); fails := fails || 'avaliou por outra loja'::text;
  exception when others then if sqlerrm <> 'order_not_found' then fails := fails || sqlerrm; end if; end;
  total := total + 1;
  begin perform public.submit_order_review('rv-loja-a', pid, 6, null); fails := fails || 'nota 6'::text;
  exception when others then if sqlerrm <> 'invalid_rating' then fails := fails || sqlerrm; end if; end;
  total := total + 1;
  begin perform public.submit_order_review('rv-loja-a', pid, 5, repeat('a', 501)); fails := fails || 'texto longo'::text;
  exception when check_violation then null; end;

  perform public.submit_order_review('rv-loja-a', pid, 4, '  <script>alert(1)</script>  ');
  total := total + 1;
  select comment into st from public.order_reviews where restaurant_id = r_a;
  if st <> '<script>alert(1)</script>' then fails := fails || 'texto alterado'::text; end if;
  total := total + 1;  -- só uma por pedido
  begin perform public.submit_order_review('rv-loja-a', pid, 1, null); fails := fails || 'avaliou duas vezes'::text;
  exception when others then if sqlerrm <> 'already_reviewed' then fails := fails || sqlerrm; end if; end;
  total := total + 1;
  if public.get_public_review_state('rv-loja-a', pid) <> 'done' then fails := fails || 'estado depois'::text; end if;

  total := total + 1;  -- balcão não tem cliente para avaliar
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.cash_open(0);  -- venda de balcão exige caixa aberto
  reset role;
  perform set_config('request.jwt.claims', '', true);
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key, status)
    values (r_a, 2, 'Balcão', '11999990000', 'counter', 'pix', 40, 40, 'rv-2', 'picked_up') returning public_id into pid_counter;
  if public.get_public_review_state('rv-loja-a', pid_counter) is not null then fails := fails || 'balcao avaliavel'::text; end if;

  total := total + 1;
  if has_function_privilege('anon', 'public.submit_order_review(text,uuid,integer,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.submit_order_review(text,uuid,integer,text)', 'EXECUTE')
     or has_table_privilege('anon', 'public.order_reviews', 'SELECT') then
    fails := fails || 'aberto ao publico'::text;
  end if;

  -- leitura: só o dono da própria loja
  for pid in select unnest(array[u_owner_a, u_staff_a, u_owner_b]) loop
    perform set_config('request.jwt.claims', json_build_object('sub', pid, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into n from public.order_reviews;
    reset role;
    total := total + 1;
    if n <> (case when pid = u_owner_a then 1 else 0 end) then fails := fails || format('leitura %s: %s', pid = u_staff_a, n); end if;
  end loop;

  if cardinality(fails) = 0 then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  end if;
  raise exception 'RESULTADO: FALHOU (%) | % verificacoes | %', cardinality(fails), total, array_to_string(fails, ' ## ');
end $$;
