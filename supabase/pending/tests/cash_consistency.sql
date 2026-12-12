-- MenuNext — F06: consistência do caixa no banco (pendente 20261212020000_cash_session_consistency.sql).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO (local ou branch). Tudo numa transação que SEMPRE termina com
-- `raise exception` (nada persiste). Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".
--
-- Regras testadas (uma conexão; a concorrência real — venda durante o fechamento e duas aberturas ao mesmo tempo —
-- está em scripts/homologacao/concurrency.mjs, com duas conexões de verdade):
--   * venda de balcão sem caixa aberto é recusada pelo BANCO (RPC e INSERT direto);
--   * toda venda de balcão grava cash_session_id da sessão aberta da MESMA loja; sessão de outra loja é recusada;
--   * entrega/retirada nunca recebem sessão de caixa;
--   * fechamento correto (abertura 100 + dinheiro 31 = 131), totais congelados no fechamento;
--   * cancelamento antes do fechamento sai da conta e fica registrado (autor, horário, motivo);
--   * cancelamento depois do fechamento NÃO muda o histórico e fica registrado como posterior ao fechamento;
--   * sessão fechada, venda de balcão e registro de cancelamento são imutáveis;
--   * privilégios: nada novo exposto a anon; registro de cancelamentos só pelo OWNER.

do $$
declare
  u_owner_a uuid := gen_random_uuid();
  u_staff_a uuid := gen_random_uuid();
  u_owner_b uuid := gen_random_uuid();
  r_a uuid; r_b uuid; cat_a uuid; cat_b uuid; p_burger uuid; p_refri uuid; p_b uuid;
  slug_a text := 'cx-loja-a'; slug_b text := 'cx-loja-b';
  sid uuid; sid_b uuid; sid_new uuid;
  o_cash uuid; o_card uuid; o_pix uuid; o_late uuid; o_online uuid;
  rec record; n bigint; err text; v numeric;
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_owner_a, 'owner-a@cx.test', jsonb_build_object('name','Dona A','phone','11999991101','document','98765432100')),
    (u_staff_a, 'staff-a@cx.test', jsonb_build_object('name','Equipe A','phone','11999991102','document','13579246828')),
    (u_owner_b, 'owner-b@cx.test', jsonb_build_object('name','Dono B','phone','11999991103','document','11144477735'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id in (u_owner_a, u_owner_b);

  insert into public.restaurants (name, slug) values ('Caixa A', slug_a) returning id into r_a;
  insert into public.restaurants (name, slug) values ('Caixa B', slug_b) returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values
    (r_a, u_owner_a, 'OWNER'), (r_a, u_staff_a, 'STAFF'), (r_b, u_owner_b, 'OWNER');
  update public.restaurants set onboarding_completed = true, status = 'active', service_pickup = true,
         payment_cash = true, payment_card = true, payment_pix = true, payment_pix_key = 'pix@cx.test',
         payment_pix_key_type = 'email' where id in (r_a, r_b);
  delete from public.business_hours where restaurant_id in (r_a, r_b);
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order)
    select r, d, '00:00', '23:59:59', 1 from unnest(array[r_a, r_b]) r, generate_series(0, 6) d;
  insert into public.categories (restaurant_id, name, display_order) values (r_a, 'cat', 1) returning id into cat_a;
  insert into public.categories (restaurant_id, name, display_order) values (r_b, 'cat', 1) returning id into cat_b;
  insert into public.products (restaurant_id, name, price, category_id, display_order) values (r_a, 'X-Burger', 25, cat_a, 1) returning id into p_burger;
  insert into public.products (restaurant_id, name, price, category_id, display_order) values (r_a, 'Refri', 6, cat_a, 2) returning id into p_refri;
  insert into public.products (restaurant_id, name, price, category_id, display_order) values (r_b, 'Produto B', 10, cat_b, 1) returning id into p_b;

  -- ---------- 1) sem caixa aberto: recusado pelo banco ----------
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform * from public.create_counter_order(slug_a, '', '', 'cash',
      jsonb_build_array(jsonb_build_object('product_id', p_burger, 'quantity', 1)), 'cx-sem-caixa');
    err := 'ok';
  exception when others then err := sqlerrm; end;
  reset role;
  total := total + 1;
  if err not ilike '%cash_not_open%' then fails := fails || format('1a: venda sem caixa aceita pela RPC (%s)', err); end if;

  begin
    insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key)
    values (r_a, 900, 'x', '', 'counter', 'cash', 1, 1, 'cx-insert-direto');
    err := 'ok';
  exception when others then err := sqlerrm; end;
  total := total + 1;
  if err not ilike '%cash_not_open%' then fails := fails || format('1b: INSERT direto de balcão sem caixa aceito (%s)', err); end if;
  total := total + 1;
  if exists (select 1 from public.orders where idempotency_key in ('cx-sem-caixa', 'cx-insert-direto')) then
    fails := fails || '1c: venda recusada deixou linha'::text;
  end if;

  -- ---------- 2) abre o caixa (R$ 100); segunda sessão na mesma loja recusada ----------
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  sid := public.cash_open(100);
  begin perform public.cash_open(10); err := 'ok'; exception when others then err := sqlerrm; end;
  reset role;
  total := total + 1;
  if err not ilike '%cash_already_open%' then fails := fails || format('2a: segunda sessao aberta (%s)', err); end if;
  begin
    insert into public.cash_sessions (restaurant_id, opened_by, opening_amount) values (r_a, u_owner_a, 1);
    err := 'ok';
  exception when others then err := sqlerrm; end;
  total := total + 1;
  if err = 'ok' then fails := fails || '2b: INSERT direto criou segunda sessao aberta'::text; end if;

  -- loja B com caixa próprio
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_b, 'role', 'authenticated')::text, true);
  set local role authenticated;
  sid_b := public.cash_open(0);
  reset role;

  -- ---------- 3) vendas: dinheiro 31, cartão 25, pix 6 ----------
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform * from public.create_counter_order(slug_a, '', '', 'cash',
    jsonb_build_array(jsonb_build_object('product_id', p_burger, 'quantity', 1), jsonb_build_object('product_id', p_refri, 'quantity', 1)),
    'cx-dinheiro');
  perform * from public.create_counter_order(slug_a, '', '', 'card',
    jsonb_build_array(jsonb_build_object('product_id', p_burger, 'quantity', 1)), 'cx-cartao');
  perform * from public.create_counter_order(slug_a, '', '', 'pix',
    jsonb_build_array(jsonb_build_object('product_id', p_refri, 'quantity', 1)), 'cx-pix');
  reset role;
  select id into o_cash from public.orders where restaurant_id = r_a and idempotency_key = 'cx-dinheiro';
  select id into o_card from public.orders where restaurant_id = r_a and idempotency_key = 'cx-cartao';
  select id into o_pix from public.orders where restaurant_id = r_a and idempotency_key = 'cx-pix';

  total := total + 1;
  select count(*) into n from public.orders where id in (o_cash, o_card, o_pix) and cash_session_id = sid;
  if n <> 3 then fails := fails || format('3a: vendas sem a sessao certa (n=%s)', n); end if;
  total := total + 1;
  select o.total into v from public.orders o where o.id = o_cash;
  if v <> 31 then fails := fails || format('3b: venda em dinheiro deveria ser 31 (%s)', v); end if;

  -- sessão de OUTRA loja: recusada
  begin
    insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key, cash_session_id)
    values (r_a, 901, 'x', '', 'counter', 'cash', 1, 1, 'cx-outra-loja', sid_b);
    err := 'ok';
  exception when others then err := sqlerrm; end;
  total := total + 1;
  if err not ilike '%cash_session_mismatch%' then fails := fails || format('3c: sessao de outra loja aceita (%s)', err); end if;

  -- retirada/entrega nunca recebem sessão
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key)
  values (r_a, 902, 'Cliente', '11999991199', 'pickup', 'cash', 40, 40, 'cx-online') returning id into o_online;
  total := total + 1;
  if (select cash_session_id from public.orders where id = o_online) is not null then fails := fails || '3d: pedido online ganhou sessao'::text; end if;
  begin
    update public.orders set cash_session_id = sid where id = o_online;
    err := 'ok';
  exception when others then err := sqlerrm; end;
  total := total + 1;
  if err = 'ok' then fails := fails || '3e: pedido online foi ligado a sessao de caixa'::text; end if;

  -- ---------- 4) cancelamento ANTES do fechamento: sai da conta, fica registrado ----------
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.cancel_order(o_card, 'cliente desistiu no balcao');
  select * into rec from public.cash_current();
  reset role;
  total := total + 1;
  if rec.orders_count <> 2 or rec.total_sales <> 37 or rec.cash_sales <> 31 or rec.card_sales <> 0 or rec.pix_sales <> 6 or rec.expected_cash <> 131 then
    fails := fails || format('4a: parcial errado (pedidos=%s total=%s dinheiro=%s cartao=%s pix=%s esperado=%s)',
      rec.orders_count, rec.total_sales, rec.cash_sales, rec.card_sales, rec.pix_sales, rec.expected_cash);
  end if;
  total := total + 1;
  select * into rec from public.cash_cancellations where order_id = o_card;
  if rec.session_id is distinct from sid or rec.after_close or rec.cancelled_by is distinct from u_staff_a
     or rec.reason is distinct from 'cliente desistiu no balcao' or rec.amount <> 25 or rec.payment_method <> 'card' or rec.cancelled_at is null then
    fails := fails || '4b: cancelamento antes do fechamento nao registrado corretamente'::text;
  end if;

  -- ---------- 5) fechamento: contado 131, esperado 131, diferença 0; congelado ----------
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select * into rec from public.cash_close(131, 'fechamento do ensaio');
  reset role;
  total := total + 1;
  if rec.expected_cash <> 131 or rec.counted_cash <> 131 or rec.difference <> 0 or rec.orders_count <> 2 or rec.total_sales <> 37 then
    fails := fails || format('5a: fechamento errado (esperado=%s contado=%s dif=%s pedidos=%s total=%s)',
      rec.expected_cash, rec.counted_cash, rec.difference, rec.orders_count, rec.total_sales);
  end if;
  total := total + 1;
  select * into rec from public.cash_sessions where id = sid;
  if rec.frozen_orders_count <> 2 or rec.frozen_total_sales <> 37 or rec.frozen_cash_sales <> 31 or rec.frozen_pix_sales <> 6
     or rec.frozen_card_sales <> 0 or rec.frozen_supplies <> 0 or rec.frozen_withdrawals <> 0 or rec.closed_by is distinct from u_staff_a then
    fails := fails || '5b: totais nao congelados no fechamento'::text;
  end if;

  -- venda depois do fechamento: recusada
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform * from public.create_counter_order(slug_a, '', '', 'cash', jsonb_build_array(jsonb_build_object('product_id', p_refri, 'quantity', 1)), 'cx-depois');
    err := 'ok';
  exception when others then err := sqlerrm; end;
  reset role;
  total := total + 1;
  if err not ilike '%cash_not_open%' then fails := fails || format('5c: venda aceita com caixa fechado (%s)', err); end if;

  -- ---------- 6) cancelamento DEPOIS do fechamento: histórico não muda; fica registrado ----------
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.cancel_order(o_pix, 'estorno apos fechamento');
  select * into rec from public.cash_history(20) h where h.session_id = sid;
  reset role;
  total := total + 1;
  if rec.orders_count <> 2 or rec.total_sales <> 37 or rec.expected_cash <> 131 or rec.counted_cash <> 131 or rec.difference <> 0 then
    fails := fails || format('6a: historico mudou depois do fechamento (pedidos=%s total=%s esperado=%s)', rec.orders_count, rec.total_sales, rec.expected_cash);
  end if;
  total := total + 1;
  select * into rec from public.cash_cancellations where order_id = o_pix;
  if not coalesce(rec.after_close, false) or rec.cancelled_by is distinct from u_owner_a or rec.reason is distinct from 'estorno apos fechamento' or rec.amount <> 6 then
    fails := fails || '6b: cancelamento posterior ao fechamento nao registrado'::text;
  end if;
  total := total + 1;
  select * into rec from public.cash_sessions where id = sid;
  if rec.frozen_total_sales <> 37 or rec.frozen_orders_count <> 2 then fails := fails || '6c: congelado mudou'::text; end if;

  -- lista de cancelamentos: OWNER vê os dois (antes e depois); STAFF e OWNER de outra loja não veem nada
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*), count(*) filter (where after_close) into rec from public.cash_cancellations_list(sid);
  reset role;
  total := total + 1;
  if rec.count <> 2 then fails := fails || format('6d: OWNER deveria ver 2 cancelamentos (%s)', rec.count); end if;
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.cash_cancellations_list(sid);
  reset role;
  total := total + 1;
  if n <> 0 then fails := fails || '6e: STAFF leu a lista de cancelamentos'::text; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_b, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.cash_cancellations_list(sid);
  reset role;
  total := total + 1;
  if n <> 0 then fails := fails || '6f: OWNER de outra loja leu cancelamentos'::text; end if;

  -- ---------- 7) imutabilidade ----------
  begin update public.cash_sessions set counted_cash = 999 where id = sid; err := 'ok'; exception when others then err := sqlerrm; end;
  total := total + 1;
  if err not ilike '%cash_session_closed%' then fails := fails || format('7a: sessao fechada alterada (%s)', err); end if;
  begin update public.cash_sessions set closed_at = null, closed_by = null where id = sid; err := 'ok'; exception when others then err := sqlerrm; end;
  total := total + 1;
  if err not ilike '%cash_session_closed%' then fails := fails || format('7b: sessao fechada reaberta (%s)', err); end if;
  begin update public.orders set total = 1 where id = o_cash; err := 'ok'; exception when others then err := sqlerrm; end;
  total := total + 1;
  if err not ilike '%counter_order_immutable%' then fails := fails || format('7c: total de venda de balcao alterado (%s)', err); end if;
  begin update public.orders set payment_method = 'pix' where id = o_cash; err := 'ok'; exception when others then err := sqlerrm; end;
  total := total + 1;
  if err not ilike '%counter_order_immutable%' then fails := fails || format('7d: forma de pagamento alterada (%s)', err); end if;
  begin update public.orders set cash_session_id = sid_b where id = o_cash; err := 'ok'; exception when others then err := sqlerrm; end;
  total := total + 1;
  if err = 'ok' then fails := fails || '7e: venda trocou de sessao'::text; end if;
  begin update public.cash_cancellations set reason = 'editado' where order_id = o_pix; err := 'ok'; exception when others then err := sqlerrm; end;
  total := total + 1;
  if err not ilike '%append_only%' then fails := fails || format('7f: registro de cancelamento editado (%s)', err); end if;
  -- status continua podendo andar (a esteira do balcão não trava)
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin perform public.advance_order_status(o_cash, 'received'); err := 'ok'; exception when others then err := sqlerrm; end;
  reset role;
  total := total + 1;
  if err <> 'ok' then fails := fails || format('7g: status de venda de balcao nao avanca (%s)', err); end if;

  -- reabrir: nova sessão, vendas novas vão para ela; a antiga segue congelada
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  sid_new := public.cash_open(50);
  perform * from public.create_counter_order(slug_a, '', '', 'cash',
    jsonb_build_array(jsonb_build_object('product_id', p_refri, 'quantity', 1)), 'cx-nova-sessao');
  reset role;
  select id into o_late from public.orders where restaurant_id = r_a and idempotency_key = 'cx-nova-sessao';
  total := total + 1;
  if (select cash_session_id from public.orders where id = o_late) is distinct from sid_new then fails := fails || '7h: venda nova fora da sessao nova'::text; end if;
  total := total + 1;
  if (select frozen_total_sales from public.cash_sessions where id = sid) <> 37 then fails := fails || '7i: sessao antiga mudou'::text; end if;

  -- ---------- 8) privilégios ----------
  total := total + 1;
  if has_table_privilege('anon', 'public.cash_cancellations', 'SELECT') or has_table_privilege('authenticated', 'public.cash_cancellations', 'SELECT')
     or has_table_privilege('authenticated', 'public.cash_cancellations', 'INSERT') or has_table_privilege('authenticated', 'public.cash_cancellations', 'UPDATE') then
    fails := fails || '8a: cash_cancellations exposta'::text;
  end if;
  total := total + 1;
  if has_function_privilege('anon', 'public.cash_cancellations_list(uuid)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public._cash_session_sales(uuid)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public._cash_session_movements(uuid)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.orders_assign_cash_session()', 'EXECUTE')
     or has_function_privilege('anon', 'public.cash_close(numeric,text)', 'EXECUTE') then
    fails := fails || '8b: funcao interna ou do caixa exposta'::text;
  end if;
  total := total + 1;
  if not (select relrowsecurity from pg_class where oid = 'public.cash_cancellations'::regclass) then
    fails := fails || '8c: cash_cancellations sem RLS'::text;
  end if;

  -- ---------- relatório ----------
  if array_length(fails, 1) is null then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  else
    raise exception 'RESULTADO: FALHOU (%) | % verificacoes | %', array_length(fails, 1), total, array_to_string(fails, ' ## ');
  end if;
end $$;
