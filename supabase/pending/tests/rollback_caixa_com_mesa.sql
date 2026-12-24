-- JON-131 revisão 2: caixa fechado com conta de mesa. Desfazer até antes do F06 (20261212020000) mantém o total;
-- desfazer o F06 diminui. Também confere a consulta de scripts/homologacao/antes-de-reverter.sql.
-- Precisa das pendentes aplicadas. Tudo é desfeito no fim (a exceção "RESULTADO" aborta a transação).
begin;

create temp table t_ctx (u uuid, r uuid, fechado uuid, aberto uuid, total int not null default 0, fails text[] not null default '{}');

create function pg_temp.confere(p_nome text, p_obtido text, p_esperado text) returns void language sql as $$
  update pg_temp.t_ctx set total = total + 1,
    fails = case when p_obtido is distinct from p_esperado then fails || format('%s: %s (esperado %s)', p_nome, p_obtido, p_esperado) else fails end;
$$;
create function pg_temp.historico() returns text language sql as $$
  select concat_ws('/', h.orders_count, h.total_sales) from pg_temp.t_ctx c, lateral public.cash_history(5) h where h.session_id = c.fechado;
$$;
create function pg_temp.pedido(p_r uuid, p_num int, p_tipo text, p_pag text, p_total numeric, p_status text default 'received') returns uuid language sql as $$
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, status, idempotency_key,
                             delivery_street, delivery_number, delivery_neighborhood, delivery_city, delivery_state, delivery_zip)
  values (p_r, p_num, 'Cliente Sintetico', case when p_tipo in ('counter', 'dine_in') then '' else '11988887777' end, p_tipo, p_pag, p_total, p_total, p_status, 'rbm-' || p_num,
          case when p_tipo = 'delivery' then 'Rua Sintetica' end, case when p_tipo = 'delivery' then '1' end, case when p_tipo = 'delivery' then 'Centro' end,
          case when p_tipo = 'delivery' then 'Sao Paulo' end, case when p_tipo = 'delivery' then 'SP' end, case when p_tipo = 'delivery' then '01000000' end)
  returning id;
$$;

do $$
declare u_owner uuid := gen_random_uuid(); r_a uuid; mesa1 uuid; mesa2 uuid; v_fechado uuid; v_aberto uuid; o_id uuid; bill uuid; run uuid;
begin
  insert into auth.users (id, email, raw_user_meta_data)
  values (u_owner, 'owner@rbm.test', jsonb_build_object('name','Dona','phone','11999990001','document','12345678062'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id = u_owner;
  insert into public.restaurants (name, slug) values ('Loja RBM', 'rbm-caixa') returning id into r_a;
  insert into public.restaurant_members (restaurant_id, user_id, role) values (r_a, u_owner, 'OWNER');
  insert into public.restaurant_tables (restaurant_id, label) values (r_a, 'Mesa 1') returning id into mesa1;
  insert into public.restaurant_tables (restaurant_id, label) values (r_a, 'Mesa 2') returning id into mesa2;
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner, 'role', 'authenticated')::text, true);

  -- caixa fechado: 2 vendas de balcão e 1 conta de mesa
  v_fechado := public.cash_open(100);
  perform pg_temp.pedido(r_a, 1, 'counter', 'cash', 25);
  perform pg_temp.pedido(r_a, 2, 'counter', 'pix', 25);
  perform set_config('menunext.table_id', mesa1::text, true);
  o_id := pg_temp.pedido(r_a, 3, 'dine_in', 'tab', 25);
  select table_bill_id into bill from public.orders where id = o_id;
  update public.orders set status = 'ready' where id = o_id;
  perform public.table_bill_close(bill, 'cash');
  perform public.cash_close(150, null);

  -- caixa aberto com conta de mesa já fechada nele
  v_aberto := public.cash_open(10);
  o_id := pg_temp.pedido(r_a, 4, 'dine_in', 'tab', 30);
  select table_bill_id into bill from public.orders where id = o_id;
  update public.orders set status = 'ready' where id = o_id;
  perform public.table_bill_close(bill, 'cash');

  -- o que a consulta precisa apontar
  perform set_config('menunext.table_id', mesa2::text, true);
  perform pg_temp.pedido(r_a, 5, 'dine_in', 'tab', 20);
  o_id := pg_temp.pedido(r_a, 6, 'pickup', 'cash', 12);
  update public.orders set scheduled_for = now() + interval '1 day', scheduled_until = now() + interval '1 day 15 minutes' where id = o_id;
  o_id := pg_temp.pedido(r_a, 7, 'pickup', 'card', 13);
  insert into public.order_payments (restaurant_id, order_id, provider, provider_ref, amount) values (r_a, o_id, 'simulado', 'rbm-pag-7', 13);
  o_id := pg_temp.pedido(r_a, 8, 'delivery', 'cash', 14);
  insert into public.courier_runs (restaurant_id, courier_name) values (r_a, 'Entregador Teste') returning id into run;
  update public.orders set courier_run_id = run, courier_name = 'Entregador Teste' where id = o_id;
  perform pg_temp.pedido(r_a, 9, 'pickup', 'cash', 15, 'picked_up'); -- concluído: não aparece

  insert into pg_temp.t_ctx (u, r, fechado, aberto) values (u_owner, r_a, v_fechado, v_aberto);
end $$;

\o /dev/null
\ir ../../../scripts/homologacao/antes-de-reverter.sql
\o

select pg_temp.confere('consulta', string_agg(split_part(motivo, ':', 1) || ' ' || split_part(referencia, ' ', 1), '; ' order by motivo, referencia),
  'caixa aberto ' || (select to_char(s.opened_at at time zone 'America/Sao_Paulo', 'DD/MM') from public.cash_sessions s, pg_temp.t_ctx c where s.id = c.aberto)
  || '; conta de mesa não fechada Mesa; entrega com link de entregador #8; pagamento online pendente #7; pedido de mesa ou iFood em aberto #5; retirada agendada #6')
  from pg_temp.antes_de_reverter where loja = 'rbm-caixa';
select pg_temp.confere('total guardado antes', concat_ws('/', vendas, total, total_se_desfizer_o_f06), '3/75.00/50.00') from pg_temp.totais_antes_de_reverter where loja = 'rbm-caixa';
select pg_temp.confere('histórico aplicado', pg_temp.historico(), '3/75.00');
select pg_temp.confere('caixa aberto aplicado', (select expected_cash::text from public.cash_current()), '40.00');
drop view pg_temp.antes_de_reverter, pg_temp.totais_antes_de_reverter;

-- parada recomendada: tudo mais novo que o F06 é desfeito
\ir ../rollback/20261224000000_cash_session_sales_by_session.down.sql
\ir ../rollback/20261223070000_ifood.down.sql
\ir ../rollback/20261223060000_cart_reminders.down.sql
\ir ../rollback/20261223050000_whatsapp_notices.down.sql
\ir ../rollback/20261223040000_online_payments.down.sql
\ir ../rollback/20261223030000_kiosk.down.sql
\ir ../rollback/20261223020000_kds_stations.down.sql
\ir ../rollback/20261223010000_order_funnel.down.sql
\ir ../rollback/20261223000000_courier.down.sql
\ir ../rollback/20261222050000_order_reviews.down.sql
\ir ../rollback/20261222040000_loyalty.down.sql
\ir ../rollback/20261222030000_scheduled_pickup.down.sql
\ir ../rollback/20261222020000_table_orders.down.sql
\ir ../rollback/20261222010000_repeat_order.down.sql
\ir ../rollback/20261222000000_delivery_delay.down.sql
\ir ../rollback/20261212095000_drop_advance_order_status_v1.down.sql
\ir ../rollback/20261212090000_revoke_public_checkout_rpcs.down.sql
\ir ../rollback/20261212030000_advance_order_status_expected.down.sql

select pg_temp.confere('histórico na parada', pg_temp.historico(), '3/75.00');
-- por isso o caixa deve ser fechado antes: aberto, o esperado perde a conta de mesa
select pg_temp.confere('caixa aberto na parada', (select expected_cash::text from public.cash_current()), '10.00');

\ir ../rollback/20261212020000_cash_session_consistency.down.sql

select pg_temp.confere('histórico sem o F06 (total diminui)', pg_temp.historico(), '2/50.00');

do $$
declare c record;
begin
  select * into c from pg_temp.t_ctx;
  if array_length(c.fails, 1) is null then
    raise exception 'RESULTADO: OK | % verificacoes', c.total;
  else
    raise exception 'RESULTADO: FALHOU (%) | % verificacoes | %', array_length(c.fails, 1), c.total, array_to_string(c.fails, ' ## ');
  end if;
end $$;
