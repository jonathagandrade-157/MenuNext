-- MenuNext — JON-201: acréscimo no prazo do pico (pendente 20261222000000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".

do $$
declare
  u_owner_a uuid := gen_random_uuid();
  u_staff_a uuid := gen_random_uuid();
  u_owner_b uuid := gen_random_uuid();
  r_a uuid; r_b uuid;
  o_before uuid; o_during uuid; o_pick uuid; o_counter uuid; o_after uuid; o_other uuid;
  v_pub uuid; v_expires timestamptz; v_local timestamp; n bigint; rec record;
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_owner_a, 'owner-a@dl.test', jsonb_build_object('name','Dona A','phone','11999993301','document','98765432100')),
    (u_staff_a, 'staff-a@dl.test', jsonb_build_object('name','Equipe A','phone','11999993302','document','13579246828')),
    (u_owner_b, 'owner-b@dl.test', jsonb_build_object('name','Dono B','phone','11999993303','document','11144477735'));
  insert into public.restaurants (name, slug, status, onboarding_completed, estimated_delivery_min_minutes, estimated_delivery_max_minutes)
    values ('Pico A', 'dl-loja-a', 'active', true, 30, 45) returning id into r_a;
  insert into public.restaurants (name, slug, status, onboarding_completed, estimated_delivery_min_minutes, estimated_delivery_max_minutes)
    values ('Pico B', 'dl-loja-b', 'active', true, 20, 30) returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values
    (r_a, u_owner_a, 'OWNER'), (r_a, u_staff_a, 'STAFF'), (r_b, u_owner_b, 'OWNER');

  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key)
    values (r_a, 1, 'c', '11999993399', 'pickup', 'cash', 10, 10, 'dl-before') returning id into o_before;

  insert into public.cash_sessions (restaurant_id, opened_by, opening_amount) values (r_a, u_owner_a, 0);

  -- STAFF liga o acréscimo
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  v_expires := public.set_delivery_delay(r_a, 20, 60);
  total := total + 1;
  if v_expires is distinct from now() + interval '60 minutes' then fails := fails || 'expiracao deveria ser agora + 60 min'::text; end if;

  -- escrita direta na tabela é recusada, mesmo para membro
  total := total + 1;
  begin
    update public.restaurant_delays set extra_minutes = 99 where restaurant_id = r_a;
    fails := fails || 'STAFF alterou a tabela direto'::text;
  exception when insufficient_privilege then null;
  end;

  -- limites e outra loja
  for rec in select * from (values (r_a, 121, 60, 'invalid_extra_minutes'), (r_a, 10, 10, 'invalid_duration'),
                                   (r_a, 10, 600, 'invalid_duration'), (r_b, 10, 60, 'not_authorized')) v(r, e, d, expected) loop
    total := total + 1;
    begin
      perform public.set_delivery_delay(rec.r, rec.e, rec.d);
      fails := fails || format('deveria recusar %s', rec.expected);
    exception when others then
      if sqlerrm <> rec.expected then fails := fails || format('erro %s, esperado %s', sqlerrm, rec.expected); end if;
    end;
  end loop;

  -- dono de outra loja não mexe nem enxerga
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_b, 'role', 'authenticated')::text, true);
  set local role authenticated;
  total := total + 1;
  begin
    perform public.set_delivery_delay(r_a, 0, 60);
    fails := fails || 'outra loja desligou o acrescimo'::text;
  exception when others then
    if sqlerrm <> 'not_authorized' then fails := fails || sqlerrm; end if;
  end;
  total := total + 1;
  select count(*) into n from public.restaurant_delays;
  if n <> 0 then fails := fails || 'outra loja enxerga o acrescimo'::text; end if;

  -- anon não liga nem lê direto; o cliente lê pelo servidor (service_role)
  reset role;
  perform set_config('request.jwt.claims', '', true);
  set local role anon;
  total := total + 1;
  begin
    perform public.set_delivery_delay(r_a, 10, 60);
    fails := fails || 'anon ligou acrescimo'::text;
  exception when insufficient_privilege then null;
  end;
  total := total + 1;
  begin
    perform public.get_public_delivery_delay('dl-loja-a');
    fails := fails || 'anon chamou a leitura direto'::text;
  exception when insufficient_privilege then null;
  end;
  reset role;
  set local role service_role;
  total := total + 1;
  select count(*) into n from public.get_public_delivery_delay('dl-loja-a') where extra_minutes = 20;
  if n <> 1 then fails := fails || 'servidor nao viu o acrescimo valido'::text; end if;
  reset role;

  -- pedidos novos recebem o acréscimo; o anterior não muda
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key,
                             delivery_zip, delivery_street, delivery_number, delivery_neighborhood, delivery_city, delivery_state)
    values (r_a, 2, 'c', '11999993399', 'delivery', 'cash', 10, 10, 'dl-during', '01001000', 'Rua', '1', 'Centro', 'São Paulo', 'SP')
    returning id, public_id into o_during, v_pub;
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key, promised_max_minutes)
    values (r_a, 3, 'c', '11999993399', 'pickup', 'cash', 10, 10, 'dl-pick', 1) returning id into o_pick;
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key)
    values (r_a, 4, 'c', '11999993399', 'counter', 'cash', 10, 10, 'dl-counter') returning id into o_counter;
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key)
    values (r_b, 1, 'c', '11999993399', 'pickup', 'cash', 10, 10, 'dl-other') returning id into o_other;

  for rec in select * from (values (o_before, 30, 45, 'anterior'), (o_during, 50, 65, 'entrega'), (o_pick, 50, 65, 'retirada'),
                                   (o_counter, null::int, null::int, 'balcao'), (o_other, 20, 30, 'outra loja')) v(id, mn, mx, label) loop
    total := total + 1;
    select count(*) into n from public.orders o
      where o.id = rec.id and o.promised_min_minutes is not distinct from rec.mn and o.promised_max_minutes is not distinct from rec.mx;
    if n <> 1 then fails := fails || format('prazo errado no pedido %s', rec.label); end if;
  end loop;

  total := total + 1;
  select count(*) into n from public.get_public_order_promise('dl-loja-a', v_pub) where promised_max_minutes = 65;
  if n <> 1 then fails := fails || 'acompanhamento sem o prazo prometido'::text; end if;
  total := total + 1;
  select count(*) into n from public.get_public_order_promise('dl-loja-b', v_pub);
  if n <> 0 then fails := fails || 'prazo lido pelo slug de outra loja'::text; end if;

  -- virada do dia: ligado às 23:30 de São Paulo, vale até 00:30 do dia seguinte e não além
  v_local := date_trunc('day', now() at time zone 'America/Sao_Paulo') + interval '1 day 30 minutes';
  update public.restaurant_delays set expires_at = v_local at time zone 'America/Sao_Paulo' where restaurant_id = r_a;
  total := total + 1;
  select count(*) into n from public.get_public_delivery_delay('dl-loja-a');
  if n <> 1 then fails := fails || 'acrescimo deveria valer antes da expiracao depois da meia-noite'::text; end if;

  -- expirado: some sozinho e o pedido novo volta ao normal; os anteriores ficam como prometidos
  update public.restaurant_delays set expires_at = now() - interval '1 second' where restaurant_id = r_a;
  total := total + 1;
  select count(*) into n from public.get_public_delivery_delay('dl-loja-a');
  if n <> 0 then fails := fails || 'acrescimo expirado continua publico'::text; end if;
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key)
    values (r_a, 5, 'c', '11999993399', 'pickup', 'cash', 10, 10, 'dl-after') returning id into o_after;
  total := total + 1;
  select count(*) into n from public.orders where (id = o_after and promised_max_minutes = 45) or (id = o_during and promised_max_minutes = 65);
  if n <> 2 then fails := fails || 'expiracao alterou prazo errado'::text; end if;

  -- OWNER volta ao normal com p_extra = 0
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.set_delivery_delay(r_a, 0, 60);
  total := total + 1;
  select count(*) into n from public.restaurant_delays where restaurant_id = r_a;
  if n <> 0 then fails := fails || 'p_extra = 0 nao removeu'::text; end if;
  reset role;

  -- loja sem prazo cadastrado não inventa prazo
  update public.restaurants set estimated_delivery_min_minutes = null, estimated_delivery_max_minutes = null where id = r_b;
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key)
    values (r_b, 2, 'c', '11999993399', 'pickup', 'cash', 10, 10, 'dl-null') returning id into o_other;
  total := total + 1;
  select count(*) into n from public.orders where id = o_other and promised_min_minutes is null and promised_max_minutes is null;
  if n <> 1 then fails := fails || 'loja sem prazo ganhou prazo'::text; end if;

  if cardinality(fails) = 0 then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  end if;
  raise exception 'RESULTADO: FALHOU (%) | % verificacoes | %', cardinality(fails), total, array_to_string(fails, ' ## ');
end $$;
