-- Totais da sessão de caixa (JON-29): congelados depois do fechamento, mesmo com cancelamento posterior; só o OWNER.
-- Tudo é desfeito no fim (a exceção "RESULTADO" faz o rollback).
create or replace function pg_temp._as(p_user uuid, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    execute p_sql into v;
  exception when others then v := 'ERR: ' || sqlerrm;
  end;
  execute 'reset role';
  return coalesce(v, '');
end $$;

do $$
declare
  u_owner uuid := gen_random_uuid(); u_staff uuid := gen_random_uuid(); u_other uuid := gen_random_uuid();
  r_a uuid; r_b uuid; sid uuid; res text; q text;
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_owner, 'owner@tt.test', jsonb_build_object('name','Dona','phone','11999990001','document','12345678062')),
    (u_staff, 'staff@tt.test', jsonb_build_object('name','Equipe','phone','11999990002','document','98765432029')),
    (u_other, 'other@tt.test', jsonb_build_object('name','Outro','phone','11999990003','document','24681357090'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id in (u_owner, u_other);
  insert into public.restaurants (name, slug) values ('Loja A', 'tt-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Loja B', 'tt-b') returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values (r_a, u_owner, 'OWNER'), (r_a, u_staff, 'STAFF'), (r_b, u_other, 'OWNER');

  sid := pg_temp._as(u_owner, 'select public.cash_open(100)::text')::uuid;
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, status, idempotency_key) values
    (r_a, 1, 'B', '', 'counter', 'cash', 31, 31, 'received', 'tt-1'),
    (r_a, 2, 'B', '', 'counter', 'pix', 59, 59, 'received', 'tt-2');
  q := format('select concat_ws(''/'', orders_count, total_sales, cash_sales, pix_sales, card_sales) from public.cash_session_totals(%L)', sid);

  res := pg_temp._as(u_owner, q); total := total + 1;
  if res <> '2/90.00/31.00/59.00/0' then fails := fails || format('sessão aberta: %s', res); end if;
  perform pg_temp._as(u_owner, 'select closed_at::text from public.cash_close(131, null)');
  update public.orders set status = 'cancelled' where restaurant_id = r_a and order_number = 2;
  res := pg_temp._as(u_owner, q); total := total + 1;
  if res <> '2/90.00/31.00/59.00/0.00' then fails := fails || format('cancelamento depois do fechamento mudou o total: %s', res); end if;
  res := pg_temp._as(u_owner, format('select status from public.cash_session_sales(%L) where order_number = 2', sid)); total := total + 1;
  if res <> 'cancelled' then fails := fails || format('lista deveria mostrar a cancelada: %s', res); end if;
  res := pg_temp._as(u_staff, q); total := total + 1;
  if res <> '' then fails := fails || format('STAFF leu os totais: %s', res); end if;
  res := pg_temp._as(u_other, q); total := total + 1;
  if res <> '' then fails := fails || format('outra loja leu os totais: %s', res); end if;
  total := total + 1;
  if has_function_privilege('anon', 'public.cash_session_totals(uuid)', 'EXECUTE') then fails := fails || 'anon pode executar'::text; end if;

  if array_length(fails, 1) is null then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  else
    raise exception 'RESULTADO: FALHOU (%) | % verificacoes | %', array_length(fails, 1), total, array_to_string(fails, ' ## ');
  end if;
end $$;
