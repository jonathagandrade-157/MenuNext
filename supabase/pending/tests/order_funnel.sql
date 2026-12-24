-- MenuNext — JON-210: funil de pedidos (pendente 20261223010000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".

do $$
declare
  u_owner_a uuid := gen_random_uuid();
  u_staff_a uuid := gen_random_uuid();
  u_owner_b uuid := gen_random_uuid();
  r_a uuid; r_b uuid; f record; n bigint;
  s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid();
  step text; u uuid;
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_owner_a, 'owner-a@fu.test', jsonb_build_object('name','Dona A','phone','11999995901','document','98765432100')),
    (u_staff_a, 'staff-a@fu.test', jsonb_build_object('name','Equipe A','phone','11999995902','document','13579246828')),
    (u_owner_b, 'owner-b@fu.test', jsonb_build_object('name','Dono B','phone','11999995903','document','11144477735'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id in (u_owner_a, u_owner_b);
  insert into public.restaurants (name, slug) values ('Funil A', 'fu-loja-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Funil B', 'fu-loja-b') returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values
    (r_a, u_owner_a, 'OWNER'), (r_a, u_staff_a, 'STAFF'), (r_b, u_owner_b, 'OWNER');

  -- 3 visitas, 2 sacolas, 1 pedido; "recarga" repete tudo sem contar de novo
  for i in 1..3 loop
    foreach step in array array['visit', 'visit'] loop
      perform public.record_funnel_event('fu-loja-a', s1, step);
      perform public.record_funnel_event('fu-loja-a', s2, step);
      perform public.record_funnel_event('fu-loja-a', s3, step);
    end loop;
    perform public.record_funnel_event('fu-loja-a', s1, 'bag');
    perform public.record_funnel_event('fu-loja-a', s2, 'bag');
    perform public.record_funnel_event('fu-loja-a', s1, 'checkout');
    perform public.record_funnel_event('fu-loja-a', s1, 'failure');  -- falhou e depois conseguiu
    perform public.record_funnel_event('fu-loja-a', s1, 'order');
  end loop;
  perform public.record_funnel_event('fu-loja-a', s2, 'out_of_area');
  perform public.record_funnel_event('fu-loja-b', s1, 'visit');

  total := total + 1;  -- entrada inválida não grava
  if public.record_funnel_event('fu-loja-a', s1, 'qualquer') or public.record_funnel_event('nao-existe', s1, 'visit')
     or public.record_funnel_event('fu-loja-a', null, 'visit') then
    fails := fails || 'aceitou entrada invalida'::text;
  end if;
  total := total + 1;
  if has_function_privilege('anon', 'public.record_funnel_event(text,uuid,text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.get_order_funnel(uuid,integer)', 'EXECUTE')
     or has_table_privilege('anon', 'public.funnel_events', 'SELECT')
     or has_table_privilege('authenticated', 'public.funnel_events', 'SELECT') then
    fails := fails || 'funil aberto'::text;
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select * into f from public.get_order_funnel(r_a, 30);
  reset role;
  total := total + 1;
  if (f.visits, f.bags, f.checkouts, f.orders) is distinct from (3::bigint, 2::bigint, 1::bigint, 1::bigint) then
    fails := fails || format('funil %s/%s/%s/%s', f.visits, f.bags, f.checkouts, f.orders);
  end if;
  total := total + 1;  -- s2 fora de área, s3 sem classificação, s1 comprou e não conta como falha
  if (f.out_of_area, f.unavailable, f.failure, f.unclassified) is distinct from (1::bigint, 0::bigint, 0::bigint, 1::bigint) then
    fails := fails || format('motivos %s/%s/%s/%s', f.out_of_area, f.unavailable, f.failure, f.unclassified);
  end if;

  foreach u in array array[u_staff_a, u_owner_b] loop
    total := total + 1;
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    set local role authenticated;
    begin perform * from public.get_order_funnel(r_a, 30); fails := fails || 'quem nao e dono leu'::text;
    exception when others then if sqlerrm <> 'not_authorized' then fails := fails || sqlerrm; end if; end;
    reset role;
  end loop;
  perform set_config('request.jwt.claims', '', true);

  total := total + 1;  -- retenção: passa de 90 dias some na próxima visita nova
  update public.funnel_events set day = day - 91 where restaurant_id = r_a and session_id = s3;
  perform public.record_funnel_event('fu-loja-a', gen_random_uuid(), 'visit');
  select count(*) into n from public.funnel_events where restaurant_id = r_a and session_id = s3;
  if n <> 0 then fails := fails || 'evento velho ficou'::text; end if;

  total := total + 1;  -- teto diário por loja contra rajada; sessão já conhecida continua contando
  insert into public.funnel_events (restaurant_id, session_id, step)
  select r_b, gen_random_uuid(), 'visit' from generate_series(1, 4999);
  if public.record_funnel_event('fu-loja-b', gen_random_uuid(), 'visit') or not public.record_funnel_event('fu-loja-b', s1, 'bag') then
    fails := fails || 'teto diario'::text;
  end if;

  if cardinality(fails) = 0 then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  end if;
  raise exception 'RESULTADO: FALHOU (%) | % verificacoes | %', cardinality(fails), total, array_to_string(fails, ' ## ');
end $$;
