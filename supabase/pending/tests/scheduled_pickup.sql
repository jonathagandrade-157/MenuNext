-- MenuNext — JON-206: retirada agendada (pendente 20261222030000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".
-- As janelas são calculadas com um "agora" fixo (terça, 2030-03-05 12:00 em São Paulo); a criação de pedido usa o
-- relógio real com a loja configurada 24 h.

do $$
declare
  u_owner_a uuid := gen_random_uuid();
  u_staff_a uuid := gen_random_uuid();
  u_owner_b uuid := gen_random_uuid();
  r_a uuid; r_b uuid; cat_a uuid; prod_a uuid;
  v_now timestamptz := timestamptz '2030-03-05 12:00:00-03';
  v_slot timestamptz; v_slot2 timestamptz; o1 uuid; o2 uuid; rec record; n bigint;
  items text;
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_owner_a, 'owner-a@ag.test', jsonb_build_object('name','Dona A','phone','11999995501','document','98765432100')),
    (u_staff_a, 'staff-a@ag.test', jsonb_build_object('name','Equipe A','phone','11999995502','document','13579246828')),
    (u_owner_b, 'owner-b@ag.test', jsonb_build_object('name','Dono B','phone','11999995503','document','11144477735'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id in (u_owner_a, u_owner_b);
  insert into public.restaurants (name, slug) values ('Agenda A', 'ag-loja-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Agenda B', 'ag-loja-b') returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values
    (r_a, u_owner_a, 'OWNER'), (r_a, u_staff_a, 'STAFF'), (r_b, u_owner_b, 'OWNER');
  update public.restaurants set onboarding_completed = true, status = 'active', service_pickup = true,
         estimated_delivery_min_minutes = 30, estimated_delivery_max_minutes = 50 where id = r_a;
  update public.restaurants set onboarding_completed = true, status = 'active', service_pickup = false where id = r_b;
  insert into public.categories (restaurant_id, name, display_order) values (r_a, 'cat', 1) returning id into cat_a;
  insert into public.products (restaurant_id, name, price, category_id, display_order)
    values (r_a, 'prato', 40, cat_a, 1) returning id into prod_a;
  items := jsonb_build_array(jsonb_build_object('product_id', prod_a, 'quantity', 1))::text;

  -- ---------- configuração ----------
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  total := total + 1;
  begin perform public.set_scheduling_settings(true, 30, 2, 60, 2, 30, '{}'); fails := fails || 'STAFF configurou'::text;
  exception when others then if sqlerrm <> 'not_authorized' then fails := fails || sqlerrm; end if; end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_b, 'role', 'authenticated')::text, true);
  set local role authenticated;
  total := total + 1;
  begin perform public.set_scheduling_settings(true, 30, 2, 60, 2, 30, '{}'); fails := fails || 'ligou sem retirada'::text;
  exception when others then if sqlerrm <> 'pickup_required' then fails := fails || sqlerrm; end if; end;
  reset role;

  total := total + 1;  -- desligado por padrão: nenhuma janela
  select count(*) into n from public._scheduling_slots(r_a, v_now);
  if n <> 0 then fails := fails || 'janelas sem configurar'::text; end if;

  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.set_scheduling_settings(true, 30, 1, 60, 2, 45, array[date '2030-03-06']);
  total := total + 1;
  begin update public.scheduling_settings set capacity = 100 where restaurant_id = r_a; fails := fails || 'escrita direta'::text;
  exception when insufficient_privilege then null; end;
  reset role;

  total := total + 1;
  if has_function_privilege('anon', 'public.create_scheduled_order(text,timestamptz,text,text,text,jsonb,text,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.create_scheduled_order(text,timestamptz,text,text,text,jsonb,text,text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.get_public_schedule_slots(text)', 'EXECUTE') then
    fails := fails || 'funcao de agendamento aberta ao publico'::text;
  end if;

  -- ---------- janelas ----------
  -- terça 18:00–19:00; sexta não entra (só 2 dias); quarta (06) é "feriado"; quinta 22:00–01:00 atravessa a meia-noite
  delete from public.business_hours where restaurant_id = r_a;
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order) values
    (r_a, 2, '12:00', '14:00', 1), (r_a, 3, '12:00', '14:00', 1), (r_a, 4, '23:00', '01:00', 1);
  total := total + 1;
  select array_agg(to_char(s.slot_start at time zone 'America/Sao_Paulo', 'DD HH24:MI') order by s.slot_start) as a
    into rec from public._scheduling_slots(r_a, v_now) s;
  -- agora 12:00 + 60 min de antecedência: 13:00 e 13:30 de terça; quinta 23:00, 23:30, 00:00 e 00:30 (dia 8)
  if rec.a <> array['05 13:00', '05 13:30', '07 23:00', '07 23:30', '08 00:00', '08 00:30'] then
    fails := fails || format('janelas: %s', rec.a);
  end if;
  total := total + 1;  -- virada do dia: 00:10 de sexta ainda enxerga a janela do turno de quinta
  select count(*) into n from public._scheduling_slots(r_a, timestamptz '2030-03-07 23:00:00-03') s
   where s.slot_start = timestamptz '2030-03-08 00:30:00-03';
  if n <> 1 then fails := fails || 'janela depois da meia-noite sumiu'::text; end if;

  delete from public.business_hours where restaurant_id = r_a;
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order)
    values (r_a, 2, '00:00', '00:00', 1);
  total := total + 1;  -- abre = fecha: 24 horas (regra mantida)
  select count(*) into n from public._scheduling_slots(r_a, v_now) s where s.slot_start < timestamptz '2030-03-06 00:00:00-03';
  if n <> 22 then fails := fails || format('24h: %s janelas hoje, esperado 22', n); end if;

  -- ---------- pedido (relógio real, loja fechada agora e aberta amanhã) ----------
  delete from public.business_hours where restaurant_id = r_a;
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order)
    values (r_a, extract(dow from ((now() at time zone 'America/Sao_Paulo')::date + 1))::smallint, '12:00', '14:00', 1);
  update public.scheduling_settings set closed_dates = '{}' where restaurant_id = r_a;
  select slot_start into v_slot from public.get_public_schedule_slots('ag-loja-a') order by slot_start limit 1;
  select slot_start into v_slot2 from public.get_public_schedule_slots('ag-loja-a') order by slot_start offset 1 limit 1;
  total := total + 1;
  if v_slot is null or v_slot2 is null then fails := fails || 'sem janelas para amanha'::text; end if;

  total := total + 1;  -- pedido imediato continua recusado com a loja fechada
  begin
    perform public.create_order('ag-loja-a', 'x', '11999990000', 'pickup', 'pix', items::jsonb, 'ag-fechada');
    fails := fails || 'imediato aceito com loja fechada'::text;
  exception when others then if sqlerrm <> 'restaurant_closed' then fails := fails || sqlerrm; end if; end;

  total := total + 1;  -- hora que não é janela
  begin
    perform public.create_scheduled_order('ag-loja-a', v_slot + interval '7 minutes', 'x', '11999990000', 'pix', items::jsonb, 'ag-x');
    fails := fails || 'hora solta aceita'::text;
  exception when others then if sqlerrm <> 'invalid_schedule' then fails := fails || sqlerrm; end if; end;

  select public_id into o1 from public.create_scheduled_order('ag-loja-a', v_slot, 'Ana', '11999990000', 'pix', items::jsonb, 'ag-1');
  total := total + 1;
  select * into rec from public.orders where public_id = o1;
  if rec.fulfillment_type <> 'pickup' or rec.scheduled_for <> v_slot or rec.scheduled_until <> v_slot + interval '30 minutes'
     or rec.kitchen_at <> v_slot - interval '45 minutes' or rec.promised_max_minutes is not null then
    fails := fails || format('agendado errado: %s', row_to_json(rec));
  end if;
  total := total + 1;  -- repetir a chave não duplica nem consome vaga
  select public_id into o2 from public.create_scheduled_order('ag-loja-a', v_slot, 'Ana', '11999990000', 'pix', items::jsonb, 'ag-1');
  if o2 is distinct from o1 then fails := fails || 'repeticao criou outro pedido'::text; end if;
  total := total + 1;  -- última vaga já ocupada
  begin
    perform public.create_scheduled_order('ag-loja-a', v_slot, 'Bia', '11999990001', 'pix', items::jsonb, 'ag-2');
    fails := fails || 'passou da capacidade'::text;
  exception when others then if sqlerrm <> 'slot_full' then fails := fails || sqlerrm; end if; end;
  total := total + 1;  -- janela cheia some da escolha
  select count(*) into n from public.get_public_schedule_slots('ag-loja-a') s where s.slot_start = v_slot;
  if n <> 0 then fails := fails || 'janela cheia ainda aparece'::text; end if;
  total := total + 1;
  select count(*) into n from public.get_public_order_schedule('ag-loja-a', o1) s where s.scheduled_for = v_slot;
  if n <> 1 then fails := fails || 'leitura publica do agendamento'::text; end if;

  -- cancelar libera a vaga
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.cancel_order((select id from public.orders where public_id = o1), 'cliente desistiu');
  reset role;
  total := total + 1;
  perform public.create_scheduled_order('ag-loja-a', v_slot, 'Bia', '11999990001', 'pix', items::jsonb, 'ag-3');
  select count(*) into n from public.orders where restaurant_id = r_a and scheduled_for = v_slot and status <> 'cancelled';
  if n <> 1 then fails := fails || 'vaga nao liberada'::text; end if;

  total := total + 1;  -- loja pausada não aceita agendamento
  update public.restaurants set status = 'paused' where id = r_a;
  begin
    perform public.create_scheduled_order('ag-loja-a', v_slot2, 'x', '11999990002', 'pix', items::jsonb, 'ag-4');
    fails := fails || 'agendou em loja pausada'::text;
  exception when others then if sqlerrm <> 'restaurant_unavailable' then fails := fails || sqlerrm; end if; end;
  update public.restaurants set status = 'active' where id = r_a;

  total := total + 1;  -- desligado de novo: nada
  update public.scheduling_settings set enabled = false where restaurant_id = r_a;
  select count(*) into n from public.get_public_schedule_slots('ag-loja-a');
  if n <> 0 then fails := fails || 'desligado ainda oferece'::text; end if;

  if cardinality(fails) = 0 then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  end if;
  raise exception 'RESULTADO: FALHOU (%) | % verificacoes | %', cardinality(fails), total, array_to_string(fails, ' ## ');
end $$;
