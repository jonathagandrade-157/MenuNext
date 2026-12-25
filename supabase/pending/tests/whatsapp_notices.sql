-- MenuNext — JON-215: fila de avisos por WhatsApp (pendente 20261223050000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".

do $$
declare
  r_a uuid; o1 uuid; o2 uuid; p1 uuid; p2 uuid; n bigint; c record; st text;
  fails text[] := '{}'; total int := 0;
begin
  insert into public.restaurants (name, slug) values ('Zap A', 'wz-loja-a') returning id into r_a;
  -- JON-225: o recurso é por loja e nasce desligado
  insert into public.restaurant_features (restaurant_id, feature, enabled, updated_by) values (r_a, 'whatsapp_notices', true, gen_random_uuid());
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key, status)
    values (r_a, 1, 'C1', '11999990001', 'pickup', 'card', 30, 30, 'wz-1', 'received') returning id, public_id into o1, p1;
  insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key, status)
    values (r_a, 2, 'C2', '11999990002', 'pickup', 'card', 30, 30, 'wz-2', 'received') returning id, public_id into o2, p2;

  total := total + 1;  -- sem consentimento, nada entra
  update public.orders set status = 'preparing' where id in (o1, o2);
  select count(*) into n from public.whatsapp_notices where order_id in (o1, o2);
  if n <> 0 then fails := fails || 'enfileirou sem consentimento'::text; end if;

  total := total + 1;
  perform public.set_whatsapp_opt_in(p1);
  perform public.set_whatsapp_opt_in(p1);
  select count(*) into n from public.whatsapp_notices where order_id = o1;
  if n <> 1 or (select whatsapp_opt_in_at from public.orders where id = o1) is null then fails := fails || 'consentimento'::text; end if;

  total := total + 1;  -- um por status, mesmo repetindo
  update public.orders set status = 'ready' where id = o1;
  update public.orders set status = 'preparing' where id = o1;
  update public.orders set status = 'ready' where id = o1;
  select count(*) into n from public.whatsapp_notices where order_id = o1;
  if n <> 2 then fails := fails || ('duplicado: ' || n); end if;

  total := total + 1;  -- consentimento tardio não vale
  update public.orders set created_at = now() - interval '1 hour' where id = o2;
  perform public.set_whatsapp_opt_in(p2);
  if (select whatsapp_opt_in_at from public.orders where id = o2) is not null then fails := fails || 'consentimento tardio'::text; end if;

  total := total + 1;  -- só o status atual sai: o "em preparo", já ultrapassado, é descartado
  select count(*) into n from public.claim_whatsapp_notices(10) x where x.public_id = p1;
  if n <> 1 or (select state from public.whatsapp_notices where order_id = o1 and status = 'preparing') <> 'skipped' then
    fails := fails || ('reserva: ' || n);
  end if;
  total := total + 1;
  select count(*) into n from public.claim_whatsapp_notices(10) x where x.public_id = p1;
  if n <> 0 then fails := fails || 'reserva repetida'::text; end if;

  total := total + 1;  -- falha volta para a fila, no máximo 3 tentativas
  for i in 1..3 loop
    perform public.finish_whatsapp_notice(w.id, false) from public.whatsapp_notices w where w.order_id = o1 and w.status = 'ready';
    update public.whatsapp_notices set next_attempt_at = now() where order_id = o1 and state = 'pending';
    perform public.claim_whatsapp_notices(10);
  end loop;
  select state into st from public.whatsapp_notices where order_id = o1 and status = 'ready';
  if st <> 'failed' then fails := fails || ('tentativas: ' || st); end if;

  total := total + 1;  -- reenvio não sai se o pedido já mudou de status
  update public.orders set status = 'picked_up' where id = o2;
  update public.orders set whatsapp_opt_in_at = now(), status = 'preparing' where id = o2;
  select x.id into c from public.claim_whatsapp_notices(10) x where x.public_id = p2 and x.status = 'preparing';
  perform public.finish_whatsapp_notice(c.id, false);
  update public.orders set status = 'ready' where id = o2;
  update public.whatsapp_notices set next_attempt_at = now() where order_id = o2 and state = 'pending';
  select string_agg(x.status, ',') into st from public.claim_whatsapp_notices(10) x where x.public_id = p2;
  if st is distinct from 'ready' then fails := fails || ('reenvio ultrapassado: ' || coalesce(st, '-')); end if;
  total := total + 1;  -- sucesso encerra
  perform public.finish_whatsapp_notice(w.id, true) from public.whatsapp_notices w where w.order_id = o2 and w.status = 'ready';
  if (select state from public.whatsapp_notices where order_id = o2 and status = 'ready') <> 'sent' then fails := fails || 'encerramento'::text; end if;

  total := total + 1;  -- aviso velho não sai
  update public.orders set status = 'picked_up' where id = o1;
  update public.whatsapp_notices set created_at = now() - interval '2 hours' where order_id = o1 and status = 'picked_up';
  select count(*) into n from public.claim_whatsapp_notices(10) x where x.public_id = p1;
  if n <> 0 then fails := fails || 'aviso atrasado'::text; end if;

  total := total + 1;  -- a fila não guarda telefone e só o servidor a toca
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'whatsapp_notices' and column_name like '%phone%')
     or has_table_privilege('anon', 'public.whatsapp_notices', 'SELECT')
     or has_table_privilege('authenticated', 'public.whatsapp_notices', 'SELECT')
     or has_function_privilege('anon', 'public.claim_whatsapp_notices(integer)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.claim_whatsapp_notices(integer)', 'EXECUTE')
     or has_function_privilege('anon', 'public.set_whatsapp_opt_in(uuid)', 'EXECUTE') then
    fails := fails || 'acesso'::text;
  end if;

  if cardinality(fails) = 0 then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  end if;
  raise exception 'RESULTADO: FALHOU (%) | % verificacoes | %', cardinality(fails), total, array_to_string(fails, ' ## ');
end $$;
