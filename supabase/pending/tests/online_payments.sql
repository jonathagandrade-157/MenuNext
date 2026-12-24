-- MenuNext — JON-214: estados do pagamento online (pendente 20261223040000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".

do $$
declare
  u_owner_a uuid := gen_random_uuid();
  u_owner_b uuid := gen_random_uuid();
  r_a uuid; r_b uuid; o1 uuid; o2 uuid; o3 uuid; pay public.order_payments; st text; n bigint;
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_owner_a, 'owner-a@pg.test', jsonb_build_object('name','Dona A','phone','11999996201','document','98765432100')),
    (u_owner_b, 'owner-b@pg.test', jsonb_build_object('name','Dono B','phone','11999996202','document','11144477735'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id in (u_owner_a, u_owner_b);
  insert into public.restaurants (name, slug) values ('Paga A', 'pg-loja-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Paga B', 'pg-loja-b') returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values (r_a, u_owner_a, 'OWNER'), (r_b, u_owner_b, 'OWNER');
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key, status)
    values (r_a, 1, 'C1', '11999990001', 'pickup', 'card', 30, 30, 'pg-1', 'received') returning id into o1;
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key, status)
    values (r_a, 2, 'C2', '11999990002', 'pickup', 'card', 45, 45, 'pg-2', 'received') returning id into o2;
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key, status)
    values (r_a, 3, 'C3', '11999990003', 'pickup', 'card', 10, 10, 'pg-3', 'cancelled') returning id into o3;

  total := total + 1;  -- o valor vem do pedido
  pay := public.create_online_payment(o1, 'simulado', 'ref-1');
  if pay.amount <> 30 or (select online_payment_status from public.orders where id = o1) <> 'pending' then fails := fails || 'criacao'::text; end if;
  total := total + 1;
  begin perform public.create_online_payment(o1, 'simulado', 'ref-x'); fails := fails || 'dois pagamentos no pedido'::text;
  exception when unique_violation then null; end;
  total := total + 1;
  begin perform public.create_online_payment(o3, 'simulado', 'ref-3'); fails := fails || 'pedido cancelado pagavel'::text;
  exception when others then if sqlerrm <> 'order_not_payable' then fails := fails || sqlerrm; end if; end;

  total := total + 1;  -- antes de o pagamento existir, o aviso não é consumido
  if public.apply_payment_event('simulado', 'ev-0', 'ref-2', r_a, 'paid', 45) <> 'unknown' then fails := fails || 'desconhecido'::text; end if;
  perform public.create_online_payment(o2, 'simulado', 'ref-2');
  total := total + 1;
  if public.apply_payment_event('simulado', 'ev-0', 'ref-2', r_a, 'paid', 45) <> 'applied' then fails := fails || 'nova tentativa perdida'::text; end if;

  total := total + 1;  -- valor e loja conferidos
  if public.apply_payment_event('simulado', 'ev-1', 'ref-1', r_a, 'paid', 29.99) <> 'amount_mismatch'
     or public.apply_payment_event('simulado', 'ev-2', 'ref-1', r_b, 'paid', 30) <> 'store_mismatch'
     or (select online_payment_status from public.orders where id = o1) <> 'pending' then
    fails := fails || 'valor ou loja'::text;
  end if;

  total := total + 1;  -- recusado e depois pago na mesma página
  if public.apply_payment_event('simulado', 'ev-3', 'ref-1', r_a, 'declined', 30) <> 'applied'
     or public.apply_payment_event('simulado', 'ev-4', 'ref-1', r_a, 'paid', 30) <> 'applied' then fails := fails || 'recusa e pago'::text; end if;
  total := total + 1;  -- duplicado não paga duas vezes
  if public.apply_payment_event('simulado', 'ev-4', 'ref-1', r_a, 'paid', 30) <> 'duplicate'
     or public.apply_payment_event('simulado', 'ev-5', 'ref-1', r_a, 'paid', 30) <> 'ignored' then fails := fails || 'duplicado'::text; end if;
  total := total + 1;  -- aviso atrasado não desfaz
  if public.apply_payment_event('simulado', 'ev-6', 'ref-1', r_a, 'expired', 30) <> 'ignored'
     or public.apply_payment_event('simulado', 'ev-7', 'ref-1', r_a, 'pending', 30) <> 'ignored' then fails := fails || 'fora de ordem'::text; end if;
  total := total + 1;  -- estorno reflete no pedido e é final
  if public.apply_payment_event('simulado', 'ev-8', 'ref-1', r_a, 'refunded', 30) <> 'applied'
     or public.apply_payment_event('simulado', 'ev-9', 'ref-1', r_a, 'paid', 30) <> 'ignored' then fails := fails || 'estorno'::text; end if;
  total := total + 1;  -- lido em comando separado: o mesmo comando ainda enxergaria o valor antigo
  select online_payment_status into st from public.orders where id = o1;
  if st is distinct from 'refunded' then fails := fails || 'estorno no pedido'::text; end if;

  total := total + 1;
  begin perform public.apply_payment_event('simulado', 'ev-10', 'ref-1', r_a, 'aprovado', 30); fails := fails || 'estado inventado'::text;
  exception when others then if sqlerrm <> 'invalid_payment_event' then fails := fails || sqlerrm; end if; end;

  total := total + 1;  -- estorno que chega antes do "pago": o pago atrasado não ressuscita
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key, status)
    values (r_a, 4, 'C4', '11999990004', 'pickup', 'card', 20, 20, 'pg-4', 'received') returning id into o3;
  perform public.create_online_payment(o3, 'simulado', 'ref-4');
  if public.apply_payment_event('simulado', 'ev-11', 'ref-4', r_a, 'refunded', 20) <> 'applied'
     or public.apply_payment_event('simulado', 'ev-12', 'ref-4', r_a, 'paid', 20) <> 'ignored' then fails := fails || 'estorno antes do pago'::text; end if;
  total := total + 1;
  select online_payment_status into st from public.orders where id = o3;
  if st is distinct from 'refunded' then fails := fails || 'ressuscitou'::text; end if;

  total := total + 1;  -- só o servidor; cada loja vê só o seu
  if has_function_privilege('anon', 'public.apply_payment_event(text,text,text,uuid,text,numeric)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.apply_payment_event(text,text,text,uuid,text,numeric)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.create_online_payment(uuid,text,text)', 'EXECUTE') then
    fails := fails || 'funcao aberta'::text;
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_b, 'role', 'authenticated')::text, true);
  set local role authenticated;
  total := total + 1;
  select count(*) into n from public.order_payments;
  if n <> 0 then fails := fails || 'outra loja leu pagamentos'::text; end if;
  total := total + 1;
  begin update public.order_payments set status = 'paid'; fails := fails || 'escrita direta'::text;
  exception when insufficient_privilege then null; end;
  reset role;

  if cardinality(fails) = 0 then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  end if;
  raise exception 'RESULTADO: FALHOU (%) | % verificacoes | %', cardinality(fails), total, array_to_string(fails, ' ## ');
end $$;
