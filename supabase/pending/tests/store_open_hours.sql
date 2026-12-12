-- MenuNext — teste da migration PENDENTE 20261212000000_store_open_hours_parity.sql (horário de funcionamento).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO (laboratório local ou projeto de homologação), DEPOIS de aplicar a migration
-- pendente. Cria usuários e lojas sintéticos numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "RESULTADO: FALHOU ...".
--
-- Os casos espelham src/lib/storeHours.test.ts (mesmos instantes, horário de Brasília = UTC-3):
-- 2026-12-09 quarta, 10 quinta, 11 sexta, 12 sábado, 13 domingo, 14 segunda.

do $$
declare
  u_owner uuid := gen_random_uuid();
  r_a uuid; r_b uuid; cat_a uuid; prod_a uuid;
  slug_a text := 'oh-loja-a';
  items text;
  fails text[] := '{}'; total int := 0;
  c record;
  got boolean;
  err text;
  def text;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_owner, 'owner@oh.test', jsonb_build_object('name','Dona Teste','phone','11999990101','document','12345678062'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id = u_owner;
  insert into public.restaurants (name, slug) values ('Loja Horario A', slug_a) returning id into r_a;
  insert into public.restaurants (name, slug) values ('Loja Horario B', 'oh-loja-b') returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values (r_a, u_owner, 'OWNER'), (r_b, u_owner, 'OWNER');

  -- ---------- 0) catálogo ----------
  total := total + 1;
  if to_regprocedure('public._restaurant_open_at(uuid,timestamptz,text)') is null then
    fails := fails || '_restaurant_open_at ausente'::text;
  end if;
  total := total + 1;
  if has_function_privilege('anon', 'public._restaurant_open_at(uuid,timestamptz,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public._restaurant_open_at(uuid,timestamptz,text)', 'EXECUTE') then
    fails := fails || '_restaurant_open_at executavel pela API'::text;
  end if;
  def := pg_get_functiondef('public.create_order(text,text,text,text,text,jsonb,text,text,text,text,text,text,text,text,text,numeric,text,numeric,text)'::regprocedure);
  total := total + 1;
  if position('_restaurant_open_at(v_restaurant.id, v_now' in def) = 0 or position('v_now_local >= bh.opens_at' in def) > 0 then
    fails := fails || 'create_order nao usa a regra nova de horario'::text;
  end if;

  -- ---------- 1) matriz de casos (loja A) ----------
  -- F02: 10:00–23:00 todos os dias + 11:00–15:00 na quarta (caso da auditoria)
  delete from public.business_hours where restaurant_id = r_a;
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order)
    select r_a, d, '10:00', '23:00', 1 from generate_series(0, 6) d;
  for c in select * from (values
      ('2026-12-09 12:30:00-03'::timestamptz, true,  'quarta 12:30'),
      ('2026-12-09 22:30:00-03', true,  'quarta 22:30 (quinta em UTC)'),
      ('2026-12-09 10:00:00-03', true,  'exatamente na abertura'),
      ('2026-12-09 09:59:59-03', false, 'um segundo antes da abertura'),
      ('2026-12-09 23:00:00-03', false, 'exatamente no fechamento'),
      ('2026-12-09 22:59:59-03', true,  'um segundo antes do fechamento'),
      ('2026-12-09 23:30:00-03', false, 'depois de fechar')
    ) as t(at, expected, label)
  loop
    total := total + 1;
    got := public._restaurant_open_at(r_a, c.at);
    if got is distinct from c.expected then fails := fails || format('F02 %s: esperado %s, veio %s', c.label, c.expected, got); end if;
  end loop;

  -- F11: sexta e sábado 18:00–02:00, domingo sem expediente
  delete from public.business_hours where restaurant_id = r_a;
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order) values
    (r_a, 5, '18:00', '02:00', 1), (r_a, 6, '18:00', '02:00', 1);
  for c in select * from (values
      ('2026-12-11 17:59:59-03'::timestamptz, false, 'sexta 17:59:59'),
      ('2026-12-11 18:00:00-03', true,  'sexta 18:00'),
      ('2026-12-11 23:59:59-03', true,  'sexta 23:59:59'),
      ('2026-12-12 00:00:00-03', true,  'sabado 00:00 (cauda de sexta)'),
      ('2026-12-12 01:59:59-03', true,  'sabado 01:59:59'),
      ('2026-12-12 02:00:00-03', false, 'sabado 02:00'),
      ('2026-12-12 12:00:00-03', false, 'sabado 12:00'),
      ('2026-12-12 20:00:00-03', true,  'sabado 20:00'),
      ('2026-12-13 01:30:00-03', true,  'domingo 01:30 (cauda de sabado, domingo fechado)'),
      ('2026-12-13 02:00:00-03', false, 'domingo 02:00'),
      ('2026-12-13 20:00:00-03', false, 'domingo 20:00'),
      ('2026-12-14 01:00:00-03', false, 'segunda 01:00')
    ) as t(at, expected, label)
  loop
    total := total + 1;
    got := public._restaurant_open_at(r_a, c.at);
    if got is distinct from c.expected then fails := fails || format('F11 %s: esperado %s, veio %s', c.label, c.expected, got); end if;
  end loop;

  -- só sábado 18:00–02:00: a madrugada de sábado não abre (era o erro do create_order antigo)
  delete from public.business_hours where restaurant_id = r_a;
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order) values (r_a, 6, '18:00', '02:00', 1);
  total := total + 1;
  if public._restaurant_open_at(r_a, '2026-12-12 01:00:00-03') then fails := fails || 'sabado 01:00 abriu so com periodo de sabado'::text; end if;
  total := total + 1;
  if not public._restaurant_open_at(r_a, '2026-12-13 01:00:00-03') then fails := fails || 'domingo 01:00 nao herdou o periodo de sabado'::text; end if;

  -- virada de semana: domingo 23:00–01:00
  delete from public.business_hours where restaurant_id = r_a;
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order) values (r_a, 0, '23:00', '01:00', 1);
  total := total + 1;
  if not public._restaurant_open_at(r_a, '2026-12-14 00:30:00-03') then fails := fails || 'segunda 00:30 nao herdou o periodo de domingo'::text; end if;
  total := total + 1;
  if public._restaurant_open_at(r_a, '2026-12-14 01:00:00-03') then fails := fails || 'segunda 01:00 deveria estar fechada'::text; end if;

  -- 24 horas: 00:00–00:00 e 10:00–10:00 na quarta; fechamento 24:00
  delete from public.business_hours where restaurant_id = r_a;
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order) values
    (r_a, 3, '00:00', '00:00', 1);
  for c in select * from (values
      ('2026-12-09 00:00:00-03'::timestamptz, true, '00-00 quarta 00:00'),
      ('2026-12-09 23:59:59-03', true,  '00-00 quarta 23:59:59'),
      ('2026-12-10 00:00:00-03', false, '00-00 quinta 00:00')
    ) as t(at, expected, label)
  loop
    total := total + 1;
    got := public._restaurant_open_at(r_a, c.at);
    if got is distinct from c.expected then fails := fails || format('%s: esperado %s, veio %s', c.label, c.expected, got); end if;
  end loop;
  update public.business_hours set opens_at = '10:00', closes_at = '10:00' where restaurant_id = r_a;
  for c in select * from (values
      ('2026-12-09 09:59:00-03'::timestamptz, false, '10-10 quarta 09:59'),
      ('2026-12-09 10:00:00-03', true,  '10-10 quarta 10:00'),
      ('2026-12-10 09:59:59-03', true,  '10-10 quinta 09:59:59'),
      ('2026-12-10 10:00:00-03', false, '10-10 quinta 10:00')
    ) as t(at, expected, label)
  loop
    total := total + 1;
    got := public._restaurant_open_at(r_a, c.at);
    if got is distinct from c.expected then fails := fails || format('%s: esperado %s, veio %s', c.label, c.expected, got); end if;
  end loop;
  update public.business_hours set opens_at = '18:00', closes_at = '24:00' where restaurant_id = r_a;
  total := total + 1;
  if not public._restaurant_open_at(r_a, '2026-12-09 23:59:59-03') then fails := fails || 'fechamento 24:00: 23:59:59 fechado'::text; end if;
  total := total + 1;
  if public._restaurant_open_at(r_a, '2026-12-10 00:00:00-03') then fails := fails || 'fechamento 24:00: quinta 00:00 aberto'::text; end if;
  update public.business_hours set opens_at = '24:00', closes_at = '02:00' where restaurant_id = r_a;
  total := total + 1;
  if public._restaurant_open_at(r_a, '2026-12-10 01:00:00-03') then fails := fails || 'abertura 24:00 (invalida) abriu a loja'::text; end if;

  -- sem períodos; dia sem expediente; isolamento entre lojas
  delete from public.business_hours where restaurant_id = r_a;
  total := total + 1;
  if public._restaurant_open_at(r_a, '2026-12-09 12:00:00-03') then fails := fails || 'loja sem periodos abriu'::text; end if;
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order)
    select r_b, d, '00:00', '00:00', 1 from generate_series(0, 6) d;
  total := total + 1;
  if public._restaurant_open_at(r_a, '2026-12-09 12:00:00-03') then fails := fails || 'horario da loja B abriu a loja A'::text; end if;
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order)
    select r_a, d, '10:00', '23:00', 1 from generate_series(1, 5) d;
  total := total + 1;
  if public._restaurant_open_at(r_a, '2026-12-13 12:00:00-03') then fails := fails || 'domingo sem expediente abriu'::text; end if;

  -- ---------- 2) create_order de ponta a ponta (agora real) ----------
  update public.restaurants set onboarding_completed = true, status = 'active', service_pickup = true,
         payment_pix = true, payment_pix_key = 'pix@oh.test', payment_pix_key_type = 'email' where id = r_a;
  insert into public.categories (restaurant_id, name, display_order) values (r_a, 'cat-oh', 1) returning id into cat_a;
  insert into public.products (restaurant_id, name, price, category_id, display_order) values (r_a, 'prod-oh', 30, cat_a, 1) returning id into prod_a;
  items := jsonb_build_array(jsonb_build_object('product_id', prod_a, 'quantity', 1))::text;

  delete from public.business_hours where restaurant_id = r_a;
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order)
    select r_a, d, '00:00', '00:00', 1 from generate_series(0, 6) d;
  -- Pelo caminho do servidor (service_role): com o F05, create_order não é mais executável por anon.
  set local role service_role;
  begin
    perform * from public.create_order(slug_a, 'Cliente Teste', '11988880000', 'pickup', 'cash', items::jsonb, 'oh-1');
    err := null;
  exception when others then err := sqlerrm;
  end;
  reset role;
  total := total + 1;
  if err is not null then fails := fails || format('pedido recusado com loja 24h: %s', err); end if;

  delete from public.business_hours where restaurant_id = r_a;
  set local role service_role;
  begin
    perform * from public.create_order(slug_a, 'Cliente Teste', '11988880000', 'pickup', 'cash', items::jsonb, 'oh-2');
    err := null;
  exception when others then err := sqlerrm;
  end;
  reset role;
  total := total + 1;
  if err is distinct from 'restaurant_closed' then fails := fails || format('loja sem horario deveria recusar com restaurant_closed, veio %s', coalesce(err, 'sucesso')); end if;

  -- ---------- relatório ----------
  if array_length(fails, 1) is null then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  else
    raise exception 'RESULTADO: FALHOU (%) | % verificacoes | %', array_length(fails, 1), total, array_to_string(fails, ' ## ');
  end if;
end $$;
