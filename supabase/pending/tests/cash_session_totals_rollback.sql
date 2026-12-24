-- JON-131: aplicar, reverter duas vezes e reaplicar 20261224000000 com o caixa fechado; o total não muda.
-- Precisa das pendentes aplicadas. Tudo é desfeito no fim (a exceção "RESULTADO" aborta a transação).
begin;

create temp table t_ctx (u uuid, r uuid, sid uuid, total int not null default 0, fails text[] not null default '{}');

do $$
declare u_owner uuid := gen_random_uuid(); r_a uuid; v_sid uuid;
begin
  insert into auth.users (id, email, raw_user_meta_data)
  values (u_owner, 'owner@rb.test', jsonb_build_object('name','Dona','phone','11999990001','document','12345678062'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id = u_owner;
  insert into public.restaurants (name, slug) values ('Loja RB', 'rb-caixa') returning id into r_a;
  insert into public.restaurant_members (restaurant_id, user_id, role) values (r_a, u_owner, 'OWNER');
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);
  v_sid := public.cash_open(100);
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, status, idempotency_key) values
    (r_a, 1, 'B', '', 'counter', 'cash', 31, 31, 'received', 'rb-1'),
    (r_a, 2, 'B', '', 'counter', 'pix', 59, 59, 'received', 'rb-2');
  perform public.cash_close(131, null);
  update public.orders set status = 'cancelled' where restaurant_id = r_a and order_number = 2;
  insert into pg_temp.t_ctx (u, r, sid) values (u_owner, r_a, v_sid);
end $$;

-- o que precisa continuar igual em qualquer estado: sessão fechada, totais gravados, histórico e pedidos
create function pg_temp.confere(p_passo text, p_com_funcao boolean) returns void language plpgsql as $$
declare c record; v text; f text[] := '{}';
begin
  select * into c from pg_temp.t_ctx;
  select concat_ws('/', s.closed_at is not null, s.frozen_orders_count, s.frozen_total_sales, s.expected_cash, s.counted_cash)
    into v from public.cash_sessions s where s.id = c.sid;
  if v is distinct from 't/2/90.00/131.00/131.00' then f := f || format('%s: sessão %s', p_passo, v); end if;
  select concat_ws('/', h.orders_count, h.total_sales) into v from public.cash_history(5) h where h.session_id = c.sid;
  if v is distinct from '2/90.00' then f := f || format('%s: histórico %s', p_passo, v); end if;
  select concat_ws('/', count(*), sum(o.total), count(*) filter (where o.status = 'cancelled')) into v from public.orders o where o.restaurant_id = c.r;
  if v is distinct from '2/90.00/1' then f := f || format('%s: pedidos %s', p_passo, v); end if;
  if (to_regprocedure('public.cash_session_totals(uuid)') is not null) <> p_com_funcao then
    f := f || format('%s: cash_session_totals %s', p_passo, case when p_com_funcao then 'ausente' else 'continua no banco' end);
  end if;
  if has_function_privilege('anon', 'public.cash_session_sales(uuid)', 'EXECUTE') then f := f || format('%s: anon lê vendas', p_passo); end if;
  update pg_temp.t_ctx set total = total + 5, fails = fails || f;
end $$;

select pg_temp.confere('aplicada', true);
\ir ../rollback/20261224000000_cash_session_sales_by_session.down.sql
select pg_temp.confere('1a reversão', false);
\ir ../rollback/20261224000000_cash_session_sales_by_session.down.sql
select pg_temp.confere('2a reversão', false);
set local search_path to public;
\ir ../20261224000000_cash_session_sales_by_session.sql
select pg_temp.confere('reaplicada', true);

do $$
declare c record; v text; f text[] := '{}';
begin
  select * into c from pg_temp.t_ctx;
  select concat_ws('/', orders_count, total_sales, cash_sales, pix_sales, card_sales) into v from public.cash_session_totals(c.sid);
  if v is distinct from '2/90.00/31.00/59.00/0.00' then f := f || format('totais reaplicados %s', v); end if;
  if has_function_privilege('anon', 'public.cash_session_totals(uuid)', 'EXECUTE') then f := f || 'anon executa cash_session_totals'::text; end if;
  f := c.fails || f;
  if array_length(f, 1) is null then
    raise exception 'RESULTADO: OK | % verificacoes', c.total + 2;
  else
    raise exception 'RESULTADO: FALHOU (%) | % verificacoes | %', array_length(f, 1), c.total + 2, array_to_string(f, ' ## ');
  end if;
end $$;
