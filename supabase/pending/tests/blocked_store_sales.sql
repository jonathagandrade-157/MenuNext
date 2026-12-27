-- MenuNext — JON-118/121: loja bloqueada não recebe pedido nem vende, mesmo chamando o banco direto.
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".
--
-- Cada caminho que cria pedido é provado aceitando com a loja liberada e recusando nos quatro bloqueios
-- (administrativo, teste vencido, atraso e cancelamento).

create function pg_temp._try(p_path text, p_key text, p_items jsonb, p_table uuid, p_owner uuid, p_staff uuid, p_slot timestamptz)
returns text language plpgsql as $f$
declare
  v_slug constant text := 'bl-loja';
  v_base jsonb := jsonb_build_object('p_slug', v_slug, 'p_customer_name', 'Cliente', 'p_customer_phone', '11999990000',
    'p_fulfillment_type', 'pickup', 'p_payment_method', 'pix', 'p_items', p_items, 'p_idempotency_key', p_key);
  v_res text;
begin
  case p_path
    when 'site' then
      perform public.create_order(v_slug, 'Cliente', '11999990000', 'pickup', 'pix', p_items, p_key);
    when 'site com total' then
      perform public.create_checkout_order(40, v_base, null, false);
    when 'mesa' then
      perform public.create_table_order(v_slug, p_table, '', p_items, p_key);
    when 'agendado' then
      perform public.create_scheduled_order(v_slug, p_slot, 'Cliente', '11999990000', 'pix', p_items, p_key);
    when 'fidelidade' then
      perform public.create_loyalty_order('00000000-0000-4000-8000-000000000001', false, v_slug, 'Cliente', '11999990000', 'pickup', 'pix', p_items, p_key);
    when 'balcao do dono', 'balcao da equipe', 'balcao com total' then
      perform set_config('request.jwt.claims', json_build_object('sub',
        case when p_path = 'balcao da equipe' then p_staff else p_owner end, 'role', 'authenticated')::text, true);
      set local role authenticated;
      if p_path = 'balcao com total' then
        perform public.create_counter_checkout_order(40, v_base);
      else
        perform public.create_counter_order(v_slug, '', '', 'cash', p_items, p_key);
      end if;
      reset role;
  end case;
  return 'aceito';
exception when others then
  -- o bloco desfaz o que a tentativa fez, inclusive o `set local role`
  v_res := sqlerrm;
  return v_res;
end $f$;

do $$
declare
  u_owner uuid := gen_random_uuid(); u_staff uuid := gen_random_uuid();
  r uuid; cat uuid; prod uuid; v_plan uuid; t1 public.restaurant_tables; items jsonb; ped jsonb;
  v_paths constant text[] := array['site', 'site com total', 'mesa', 'agendado', 'fidelidade', 'balcao do dono',
    'balcao da equipe', 'balcao com total'];
  v_path text; v_block text; res text; n bigint; n_before bigint; v_existing uuid; i int := 0; v_slot timestamptz;
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_owner, 'owner@bl.test', jsonb_build_object('name','Dona','phone','11999997701','document','98765432100')),
    (u_staff, 'staff@bl.test', jsonb_build_object('name','Equipe','phone','11999997702','document','13579246828'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id in (u_owner, u_staff);
  insert into public.restaurants (name, slug) values ('Bloqueio', 'bl-loja') returning id into r;
  insert into public.restaurant_members (restaurant_id, user_id, role) values (r, u_owner, 'OWNER'), (r, u_staff, 'STAFF');
  update public.restaurants set onboarding_completed = true, status = 'active', service_pickup = true, payment_pix = true,
         payment_pix_key = 'pix@bl.test', payment_pix_key_type = 'email',
         estimated_delivery_min_minutes = 30, estimated_delivery_max_minutes = 50 where id = r;
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order)
    select r, d, '00:00', '00:00', 1 from generate_series(0, 6) d;
  insert into public.categories (restaurant_id, name, display_order) values (r, 'cat', 1) returning id into cat;
  insert into public.products (restaurant_id, name, price, category_id, display_order)
    values (r, 'prato', 40, cat, 1) returning id into prod;
  insert into public.ifood_merchants (restaurant_id, merchant_id) values (r, 'm-bl');
  items := jsonb_build_array(jsonb_build_object('product_id', prod, 'quantity', 1));
  ped := jsonb_build_object('type', 'pickup', 'customerName', 'Cliente', 'displayId', '1', 'total', 40,
    'paymentMethod', 'ifood', 'items', jsonb_build_array(jsonb_build_object('name', 'prato', 'quantity', 1, 'unitPrice', 40, 'total', 40)));
  insert into public.plans (name, price) values ('Plano BL', 10) returning id into v_plan;

  perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  t1 := public.table_create('1');
  perform public.set_scheduling_settings(true, 30, 20, 60, 2, 30, '{}');
  perform public.cash_open(0);
  reset role;

  -- horário lido com a loja liberada: bloqueada, a vitrine não oferece nenhum
  select s.slot_start into v_slot from public.get_public_schedule_slots('bl-loja') s order by s.slot_start offset 2 limit 1;

  -- controle: liberada, todo caminho aceita (sem isto a recusa abaixo não provaria nada)
  foreach v_path in array v_paths loop
    i := i + 1; total := total + 1;
    res := pg_temp._try(v_path, 'ok-' || i, items, t1.code, u_owner, u_staff, v_slot);
    if res <> 'aceito' then fails := fails || format('liberada/%s: %s', v_path, res); end if;
  end loop;
  total := total + 1;
  res := public.apply_ifood_event('bl-0', 'm-bl', 'bl-p0', 'PLC', now(), ped);
  if res <> 'created' then fails := fails || format('liberada/ifood: %s', res); end if;
  select order_id into v_existing from public.ifood_orders where external_id = 'bl-p0';

  foreach v_block in array array['blocked', 'trial_expired', 'overdue', 'cancelled'] loop
    case v_block
      when 'blocked' then
        insert into public.billing_subscriptions (restaurant_id, plan_id, amount, status, activated_at, provider_customer_id,
          provider_subscription_id, admin_blocked_at, admin_block_reason)
          values (r, v_plan, 10, 'active', now(), 'cus_000000000BL1', 'sub_000000000BL1', now(), 'teste');
      when 'trial_expired' then
        update public.profiles set trial_ends_at = now() - interval '1 day' where user_id = u_owner;
      else
        update public.restaurants set subscription_status = v_block where id = r;
    end case;
    total := total + 1;
    if public._restaurant_access_state(r) is distinct from v_block then
      fails := fails || format('estado esperado %s, veio %s', v_block, public._restaurant_access_state(r));
    end if;
    select count(*) into n_before from public.orders where restaurant_id = r;

    foreach v_path in array v_paths loop
      i := i + 1; total := total + 1;
      res := pg_temp._try(v_path, 'bl-' || i, items, t1.code, u_owner, u_staff, v_slot);
      if res <> 'restaurant_unavailable' then fails := fails || format('%s/%s: %s', v_block, v_path, res); end if;
    end loop;
    total := total + 1;
    res := public.apply_ifood_event('bl-' || v_block, 'm-bl', 'bl-' || v_block, 'PLC', now(), ped);
    select count(*) into n from public.orders where restaurant_id = r;
    if res <> 'store_blocked' or n <> n_before then fails := fails || format('%s/ifood: %s (%s pedidos novos)', v_block, res, n - n_before); end if;

    case v_block
      when 'blocked' then
        -- pedido que já existia continua podendo ser concluído
        total := total + 1;
        res := public.apply_ifood_event('bl-fim', 'm-bl', 'bl-p0', 'CON', now(), null);
        if res <> 'updated' or (select status from public.orders where id = v_existing) <> 'picked_up' then
          fails := fails || format('concluir pedido existente: %s', res);
        end if;
        delete from public.billing_subscriptions where restaurant_id = r;
      when 'trial_expired' then
        update public.profiles set trial_ends_at = now() + interval '30 days' where user_id = u_owner;
      else
        update public.restaurants set subscription_status = 'active' where id = r;
    end case;
  end loop;

  -- escrita direta na tabela: nem o dono logado insere pedido
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
  set local role authenticated;
  total := total + 1;
  begin
    insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key)
    values (r, 9999, 'X', '11999990000', 'pickup', 'pix', 1, 1, 'direto');
    fails := fails || 'dono inseriu pedido direto'::text;
  exception when insufficient_privilege then null; end;
  reset role;

  -- guarda para o que vier: quem insere pedido confere o bloqueio, e todo create_*order passa por quem confere
  total := total + 1;
  select count(*), string_agg(p.proname, ', ') into n, res from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prosrc ~* 'insert\s+into\s+(public\.)?orders\M'
     and p.prosrc !~ '_restaurant_access_state';
  if n <> 0 then fails := fails || format('insere pedido sem conferir o bloqueio: %s', res); end if;
  total := total + 1;
  select count(*), string_agg(p.proname, ', ') into n, res from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.proname ~ '^create_.*order$' and p.proname <> 'create_order'
     and p.prosrc !~ '(public\.)?create_(order|counter_order|table_order|scheduled_order|loyalty_order)\s*\(';
  if n <> 0 then fails := fails || format('cria pedido por fora do create_order: %s', res); end if;

  if array_length(fails, 1) is null then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  else
    raise exception 'RESULTADO: FALHOU (%) | % | %', array_length(fails, 1), total, array_to_string(fails, ' ## ');
  end if;
end $$;
