-- MenuNext — F12: advance_order_status com status esperado (pendentes 20261212030000 e 20261212095000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO (local ou branch). Tudo numa transação que SEMPRE termina com
-- `raise exception` (nada persiste). Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".
--
-- Regras testadas (uma conexão; os dois operadores AO MESMO TEMPO estão em scripts/homologacao/concurrency.mjs):
--   * só existe a versão com p_expected_status (a de 1 argumento foi removida);
--   * só avança se o status atual == esperado; senão status_conflict (SQLSTATE PT409, DETAIL = status atual),
--     sem mudar o pedido e sem gravar histórico;
--   * clique de tela desatualizada é recusado; nenhuma etapa é pulada; exatamente 1 linha de histórico por avanço;
--   * esteiras completas de retirada e entrega; estados finais recusados;
--   * membro de outra loja recebe not_authorized ANTES de qualquer comparação (não vaza o status);
--   * anon não executa; status esperado inválido é recusado.

do $$
declare
  u_owner_a uuid := gen_random_uuid();
  u_staff_a uuid := gen_random_uuid();
  u_owner_b uuid := gen_random_uuid();
  r_a uuid; r_b uuid;
  o_pick uuid; o_deliv uuid; o_stale uuid; o_cancel uuid;
  st text; n bigint; err text; v_state text; v_detail text;
  steps text[]; i int;
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_owner_a, 'owner-a@st.test', jsonb_build_object('name','Dona A','phone','11999992201','document','98765432100')),
    (u_staff_a, 'staff-a@st.test', jsonb_build_object('name','Equipe A','phone','11999992202','document','13579246828')),
    (u_owner_b, 'owner-b@st.test', jsonb_build_object('name','Dono B','phone','11999992203','document','11144477735'));
  insert into public.restaurants (name, slug) values ('Status A', 'st-loja-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Status B', 'st-loja-b') returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values
    (r_a, u_owner_a, 'OWNER'), (r_a, u_staff_a, 'STAFF'), (r_b, u_owner_b, 'OWNER');
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key) values
    (r_a, 1, 'c', '11999992299', 'pickup', 'cash', 10, 10, 'st-pick') returning id into o_pick;
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key,
                             delivery_zip, delivery_street, delivery_number, delivery_neighborhood, delivery_city, delivery_state)
    values (r_a, 2, 'c', '11999992299', 'delivery', 'cash', 10, 10, 'st-deliv', '01001000', 'Rua', '1', 'Centro', 'São Paulo', 'SP')
    returning id into o_deliv;
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key) values
    (r_a, 3, 'c', '11999992299', 'pickup', 'cash', 10, 10, 'st-stale') returning id into o_stale;
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key) values
    (r_a, 4, 'c', '11999992299', 'pickup', 'cash', 10, 10, 'st-cancel') returning id into o_cancel;

  -- ---------- 1) assinatura e privilégios ----------
  total := total + 1;
  if to_regprocedure('public.advance_order_status(uuid)') is not null then
    fails := fails || '1a: versao sem status esperado ainda existe'::text;
  end if;
  total := total + 1;
  if has_function_privilege('anon', 'public.advance_order_status(uuid,text)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.advance_order_status(uuid,text)', 'EXECUTE') then
    fails := fails || '1b: privilegios errados (anon executa ou authenticated nao)'::text;
  end if;

  -- ---------- 2) status esperado diferente: status_conflict, nada muda ----------
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform public.advance_order_status(o_pick, 'preparing');
    err := 'ok';
  exception when others then
    get stacked diagnostics err = message_text, v_state = returned_sqlstate, v_detail = pg_exception_detail;
  end;
  reset role;
  total := total + 1;
  if err <> 'status_conflict' or v_state <> 'PT409' or v_detail <> 'received' then
    fails := fails || format('2a: esperado status_conflict/PT409/received, veio %s/%s/%s', err, v_state, v_detail);
  end if;
  total := total + 1;
  select status into st from public.orders where id = o_pick;
  select count(*) into n from public.order_status_history where order_id = o_pick;
  if st <> 'received' or n <> 0 then fails := fails || format('2b: conflito mudou o pedido (status=%s historico=%s)', st, n); end if;

  -- ---------- 3) esteira de retirada completa, sem pular, 1 histórico por passo ----------
  steps := array['received', 'confirmed', 'preparing', 'ready', 'picked_up'];
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  for i in 1 .. 4 loop
    select status into st from public.advance_order_status(o_pick, steps[i]);
    if st is distinct from steps[i + 1] then fails := fails || format('3a: passo %s foi para %s (esperado %s)', i, st, steps[i + 1]); end if;
  end loop;
  begin perform public.advance_order_status(o_pick, 'picked_up'); err := 'ok'; exception when others then err := sqlerrm; end;
  reset role;
  total := total + 4;
  total := total + 1;
  if err <> 'invalid_transition' then fails := fails || format('3b: estado final avancou (%s)', err); end if;
  total := total + 1;
  -- (created_at é o mesmo dentro da transação do teste: ordena pela posição na esteira)
  select string_agg(from_status || '>' || to_status, ',' order by array_position(array['received','confirmed','preparing','ready'], from_status)) into st
    from public.order_status_history where order_id = o_pick;
  if st is distinct from 'received>confirmed,confirmed>preparing,preparing>ready,ready>picked_up' then
    fails := fails || format('3c: historico da retirada inesperado (%s)', st);
  end if;
  total := total + 1;
  select count(*) into n from public.order_status_history where order_id = o_pick and changed_by = u_staff_a;
  if n <> 4 then fails := fails || format('3d: autor do historico errado (%s de 4)', n); end if;

  -- ---------- 4) esteira de entrega completa ----------
  steps := array['received', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'delivered'];
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  for i in 1 .. 5 loop
    select status into st from public.advance_order_status(o_deliv, steps[i]);
    if st is distinct from steps[i + 1] then fails := fails || format('4a: entrega passo %s foi para %s', i, st); end if;
  end loop;
  reset role;
  total := total + 5;
  total := total + 1;
  select count(*) into n from public.order_status_history where order_id = o_deliv;
  if n <> 5 then fails := fails || format('4b: entrega deveria ter 5 historicos (%s)', n); end if;

  -- ---------- 5) tela desatualizada: dois cliques com o MESMO status visto ----------
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.advance_order_status(o_stale, 'received');
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform public.advance_order_status(o_stale, 'received');
    err := 'ok';
  exception when others then get stacked diagnostics err = message_text, v_detail = pg_exception_detail; end;
  reset role;
  total := total + 1;
  if err <> 'status_conflict' or v_detail <> 'confirmed' then
    fails := fails || format('5a: clique de tela desatualizada aceito (%s/%s)', err, v_detail);
  end if;
  total := total + 1;
  select status into st from public.orders where id = o_stale;
  select count(*) into n from public.order_status_history where order_id = o_stale;
  if st <> 'confirmed' or n <> 1 then fails := fails || format('5b: pulou etapa ou duplicou historico (status=%s historico=%s)', st, n); end if;

  -- ---------- 6) cancelado não avança ----------
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.cancel_order(o_cancel, 'ensaio');
  begin perform public.advance_order_status(o_cancel, 'cancelled'); err := 'ok'; exception when others then err := sqlerrm; end;
  reset role;
  total := total + 1;
  if err <> 'invalid_transition' then fails := fails || format('6a: cancelado avancou (%s)', err); end if;

  -- ---------- 7) outra loja: not_authorized antes de comparar (não vaza status) ----------
  perform set_config('request.jwt.claims', json_build_object('sub', u_owner_b, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin perform public.advance_order_status(o_stale, 'received'); err := 'ok'; exception when others then err := sqlerrm; end;
  reset role;
  total := total + 1;
  if err <> 'not_authorized' then fails := fails || format('7a: outra loja recebeu %s (deveria ser not_authorized)', err); end if;

  -- ---------- 8) status esperado inválido; sem login; anon ----------
  perform set_config('request.jwt.claims', json_build_object('sub', u_staff_a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin perform public.advance_order_status(o_stale, null); err := 'ok'; exception when others then err := sqlerrm; end;
  total := total + 1;
  if err <> 'invalid_expected_status' then fails := fails || format('8a: esperado nulo aceito (%s)', err); end if;
  begin perform public.advance_order_status(o_stale, 'qualquer'); err := 'ok'; exception when others then err := sqlerrm; end;
  total := total + 1;
  if err <> 'invalid_expected_status' then fails := fails || format('8b: esperado invalido aceito (%s)', err); end if;
  reset role;
  perform set_config('request.jwt.claims', '{}', true);
  set local role anon;
  begin perform public.advance_order_status(o_stale, 'confirmed'); err := 'ok'; exception when others then err := sqlerrm; end;
  reset role;
  total := total + 1;
  if err not ilike '%permission denied%' then fails := fails || format('8c: anon executou (%s)', err); end if;
  total := total + 1;
  select status into st from public.orders where id = o_stale;
  if st <> 'confirmed' then fails := fails || format('8d: recusas mudaram o pedido (%s)', st); end if;

  -- ---------- relatório ----------
  if array_length(fails, 1) is null then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  else
    raise exception 'RESULTADO: FALHOU (%) | % verificacoes | %', array_length(fails, 1), total, array_to_string(fails, ' ## ');
  end if;
end $$;
