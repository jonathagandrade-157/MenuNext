-- MenuNext — JON-218: pedidos do iFood (pendente 20261223070000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".

do $$
declare
  u_a uuid := gen_random_uuid(); u_b uuid := gen_random_uuid();
  r_a uuid; r_b uuid; cat uuid; prod uuid; o record; n bigint; res text; ped jsonb; ret jsonb;
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_a, 'owner-a@if.test', jsonb_build_object('name','Dona A','phone','11999996218','document','98765432100')),
    (u_b, 'owner-b@if.test', jsonb_build_object('name','Dono B','phone','11999996219','document','11144477735'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id in (u_a, u_b);
  insert into public.restaurants (name, slug) values ('iFood A', 'if-loja-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('iFood B', 'if-loja-b') returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values (r_a, u_a, 'OWNER'), (r_b, u_b, 'OWNER');
  insert into public.categories (restaurant_id, name, display_order) values (r_a, 'Lanches', 0) returning id into cat;
  insert into public.products (restaurant_id, category_id, name, price, display_order) values (r_a, cat, 'X-Burger', 20, 0) returning id into prod;
  insert into public.ifood_merchants (restaurant_id, merchant_id) values (r_a, 'm-a'), (r_b, 'm-b');

  ped := jsonb_build_object('type','delivery','customerName','Cliente Teste','phone','0800 000 0000','displayId','4821',
    'total', 51.99, 'discount', 5, 'deliveryFee', 7, 'paymentMethod','ifood',
    'address', jsonb_build_object('street','Rua Um','number','10','neighborhood','Centro','city','São Paulo','state','SP'),
    'items', jsonb_build_array(jsonb_build_object('externalCode', prod::text, 'name','X-Burger','quantity',2,'unitPrice',20,'total',46,
      'options', jsonb_build_array(jsonb_build_object('name','Bacon','unitPrice',3,'total',6)))));
  ret := ped || jsonb_build_object('type','pickup','paymentMethod','cash','changeFor',100);

  total := total + 1;  -- loja errada: nada é gravado
  res := public.apply_ifood_event('e0', 'm-zzz', 'p1', 'PLC', now(), ped);
  if res <> 'unknown_merchant' or exists (select 1 from public.orders where restaurant_id in (r_a, r_b)) then
    fails := fails || ('loja errada: ' || res); end if;

  total := total + 1;  -- pedido entra uma vez, com itens, adicional, produto ligado e valores coerentes
  res := public.apply_ifood_event('e1', 'm-a', 'p1', 'PLC', now(), ped);
  select * into o from public.orders where restaurant_id = r_a;
  if res <> 'created' or o.channel <> 'ifood' or o.channel_reference <> '4821' or o.status <> 'received'
     or o.total <> 51.99 or o.subtotal <> 49.99 or o.payment_method <> 'ifood' or o.cash_session_id is not null
     or (select count(*) from public.order_items where order_id = o.id and product_id = prod) <> 1
     or (select count(*) from public.order_item_addons a join public.order_items i on i.id = a.order_item_id where i.order_id = o.id) <> 1
  then fails := fails || ('criacao: ' || res || ' ' || o.status || ' ' || o.subtotal); end if;

  total := total + 1;  -- evento repetido e "novo pedido" com outro id de evento: continua um só
  res := public.apply_ifood_event('e1', 'm-a', 'p1', 'PLC', now(), ped);
  if res <> 'duplicate' then fails := fails || ('repetido: ' || res); end if;
  total := total + 1;
  res := public.apply_ifood_event('e1b', 'm-a', 'p1', 'PLC', now(), ped);
  select count(*) into n from public.orders where restaurant_id = r_a;
  if res <> 'ignored' or n <> 1 then fails := fails || ('segundo PLC: ' || res || ' ' || n); end if;

  total := total + 1;  -- outra loja não mexe no pedido alheio
  res := public.apply_ifood_event('e2', 'm-b', 'p1', 'CAN', now(), null);
  if res <> 'unknown_merchant' or (select status from public.orders where id = o.id) <> 'received' then
    fails := fails || ('loja b: ' || res); end if;

  total := total + 1;  -- fora de ordem: DSP antes de CFM; o CFM atrasado não volta
  res := public.apply_ifood_event('e3', 'm-a', 'p1', 'DSP', now(), null);
  perform public.apply_ifood_event('e4', 'm-a', 'p1', 'CFM', now(), null);
  if res <> 'updated' or (select status from public.orders where id = o.id) <> 'out_for_delivery' then
    fails := fails || 'fora de ordem'::text; end if;

  total := total + 1;  -- cancelamento reflete, com histórico, e nada depois reabre
  res := public.apply_ifood_event('e5', 'm-a', 'p1', 'CAN', now(), null);
  perform public.apply_ifood_event('e6', 'm-a', 'p1', 'CON', now(), null);
  if res <> 'updated' or (select status from public.orders where id = o.id) <> 'cancelled'
     or not exists (select 1 from public.order_status_history where order_id = o.id and to_status = 'cancelled') then
    fails := fails || ('cancelamento: ' || res); end if;

  total := total + 1;  -- cancelamento que chega primeiro: entra já cancelado e o PLC atrasado não reativa
  res := public.apply_ifood_event('e7', 'm-a', 'p2', 'CAN', now(), ped);
  perform public.apply_ifood_event('e8', 'm-a', 'p2', 'PLC', now(), ped);
  select count(*) into n from public.orders where restaurant_id = r_a and idempotency_key = 'ifood:p2' and status = 'cancelled';
  if res <> 'created' or n <> 1 then fails := fails || ('cancel primeiro: ' || res); end if;

  total := total + 1;  -- evento sem os dados do pedido desconhecido não é consumido
  res := public.apply_ifood_event('e9', 'm-a', 'p3', 'CFM', now(), null);
  if res <> 'needs_order' or exists (select 1 from public.ifood_events where event_id = 'e9') then
    fails := fails || ('sem dados: ' || res); end if;

  total := total + 1;  -- retirada em dinheiro: sem endereço/taxa, troco guardado, conclusão = retirado
  res := public.apply_ifood_event('e10', 'm-a', 'p3', 'PLC', now(), ret);
  perform public.apply_ifood_event('e11', 'm-a', 'p3', 'CON', now(), null);
  select * into o from public.orders where restaurant_id = r_a and idempotency_key = 'ifood:p3';
  if res <> 'created' or o.status <> 'picked_up' or o.delivery_street is not null or o.delivery_fee <> 0
     or o.change_for <> 100 or o.payment_method <> 'cash' then fails := fails || ('retirada: ' || res || ' ' || o.status); end if;

  total := total + 1;  -- código desconhecido só é registrado; dados ruins não criam pedido
  if public.apply_ifood_event('e12', 'm-a', 'p3', 'XYZ', now(), null) <> 'ignored'
     or public.apply_ifood_event('e13', 'm-a', 'p4', 'PLC', now(), ped || '{"items":[]}'::jsonb) <> 'invalid'
     or public.apply_ifood_event('e14', 'm-a', 'p5', 'PLC', now(), ped || '{"total":-1}'::jsonb) <> 'invalid'
  then fails := fails || 'codigo/dados'::text; end if;

  total := total + 1;  -- pagamento "ifood" e telefone vazio só em pedido do canal
  begin
    insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key)
    values (r_a, 9001, 'X', '11999990000', 'pickup', 'ifood', 1, 1, 'x1');
    fails := fails || 'ifood sem canal'::text;
  exception when check_violation then null; end;
  total := total + 1;
  begin
    insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key)
    values (r_a, 9002, 'X', '', 'pickup', 'pix', 1, 1, 'x2');
    fails := fails || 'telefone vazio sem canal'::text;
  exception when check_violation then null; end;

  total := total + 1;  -- chave pública e usuário logado não executam nem leem o vínculo
  if has_function_privilege('anon', 'public.apply_ifood_event(text,text,text,text,timestamptz,jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.apply_ifood_event(text,text,text,text,timestamptz,jsonb)', 'execute')
     or has_table_privilege('authenticated', 'public.ifood_merchants', 'select')
     or has_table_privilege('authenticated', 'public.ifood_merchants', 'insert') then
    fails := fails || 'privilegios'::text; end if;

  if array_length(fails, 1) is null then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  else
    raise exception 'RESULTADO: FALHOU (%) | % | %', array_length(fails, 1), total, array_to_string(fails, ' ## ');
  end if;
end $$;
