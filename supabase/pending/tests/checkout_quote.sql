-- MenuNext — TOTAL-CHECKOUT: cotação da tela = pedido gravado (pendente 20261226000000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".

-- Telefone sintético diferente a cada pedido (o freio de pedidos repetidos vale aqui também).
create function pg_temp.fone() returns text language sql volatile as
  $f$ select '119' || lpad(floor(random() * 100000000)::bigint::text, 8, '0') $f$;

do $$
declare
  u_owner uuid := gen_random_uuid();
  r_a uuid; r_k uuid; cat_a uuid; cat_k uuid; prod_a uuid; prod_k uuid; grp uuid; add_a uuid; o1 uuid;
  rec record; q record; s record; n bigint; i int := 0;
  token text := gen_random_uuid()::text;
  prod_b uuid; add_b uuid; full_order jsonb; full_items jsonb; k text; v jsonb;
  items jsonb; one jsonb; two jsonb; with_addon jsonb; one_k jsonb; base jsonb;
  t_a uuid; t_b uuid; slot_a timestamptz; slot_b timestamptz; mesa jsonb; agenda jsonb; t0 numeric; price0 numeric;
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_owner, 'owner@cq.test', jsonb_build_object('name','Dona Q','phone','11999995522','document','98765432100'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id = u_owner;
  insert into public.restaurants (name, slug) values ('Cotacao A', 'cq-loja-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Cotacao KM', 'cq-loja-km') returning id into r_k;
  insert into public.restaurant_members (restaurant_id, user_id, role) values (r_a, u_owner, 'OWNER'), (r_k, u_owner, 'OWNER');
  update public.restaurants set onboarding_completed = true, status = 'active', service_delivery = true,
         service_pickup = true, delivery_fee = 5, minimum_order_value = 20, free_delivery_threshold = 45
   where id = r_a;
  update public.restaurants set onboarding_completed = true, status = 'active', service_delivery = true,
         delivery_fee = 2.5, delivery_fee_method = 'per_km', delivery_radius_km = 10
   where id = r_k;
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order)
    select r, d, '00:00', '00:00', 1 from unnest(array[r_a, r_k]) r, generate_series(0, 6) d;
  insert into public.categories (restaurant_id, name, display_order) values (r_a, 'cat', 1) returning id into cat_a;
  insert into public.categories (restaurant_id, name, display_order) values (r_k, 'cat', 1) returning id into cat_k;
  insert into public.products (restaurant_id, name, price, category_id, display_order)
    values (r_a, 'prato', 25, cat_a, 1) returning id into prod_a;
  insert into public.products (restaurant_id, name, price, category_id, display_order)
    values (r_k, 'prato', 25, cat_k, 1) returning id into prod_k;
  insert into public.addon_groups (restaurant_id, name, min_selections, max_selections, display_order)
    values (r_a, 'extras', 0, 3, 1) returning id into grp;
  insert into public.addons (restaurant_id, addon_group_id, name, price, display_order)
    values (r_a, grp, 'queijo', 3.5, 1) returning id into add_a;
  insert into public.product_addon_groups (restaurant_id, product_id, addon_group_id, display_order) values (r_a, prod_a, grp, 1);
  insert into public.delivery_zones (restaurant_id, neighborhood, delivery_fee, minimum_order_value, is_active) values
    (r_a, 'Bairro Caro', 12, null, true), (r_a, 'Bairro Mínimo', 8, 40, true), (r_a, 'Desligado', 99, 99, false);
  insert into public.coupons (restaurant_id, code, discount_type, discount_value) values (r_a, 'DEZ', 'percent', 10);
  one := jsonb_build_array(jsonb_build_object('product_id', prod_a, 'quantity', 1));
  two := jsonb_build_array(jsonb_build_object('product_id', prod_a, 'quantity', 2));
  with_addon := jsonb_build_array(jsonb_build_object('product_id', prod_a, 'quantity', 2, 'addon_ids', jsonb_build_array(add_a)));
  one_k := jsonb_build_array(jsonb_build_object('product_id', prod_k, 'quantity', 1));

  -- ---------- cotação = pedido gravado, caso a caso ----------
  for s in
    select * from (values
      ('bairro com taxa',          'cq-loja-a',  'delivery', one, 'Bairro Caro',       null::numeric, null::text, 37.00::numeric),
      ('maiusculas e espacos',     'cq-loja-a',  'delivery', one, '  BAIRRO CARO ',    null, null, 37.00),
      ('acento igual',             'cq-loja-a',  'delivery', two, 'bairro mínimo',     null, null, 50.00),
      ('sem acento nao casa',      'cq-loja-a',  'delivery', one, 'Bairro Minimo',     null, null, 30.00),
      ('zona desligada',           'cq-loja-a',  'delivery', one, 'Desligado',         null, null, 30.00),
      ('frete gratis',             'cq-loja-a',  'delivery', two, 'Centro',            null, null, 50.00),
      ('taxa de bairro + gratis',  'cq-loja-a',  'delivery', two, 'Bairro Caro',       null, null, 50.00),
      ('sem zona',                 'cq-loja-a',  'delivery', one, 'Centro',            null, null, 30.00),
      ('cupom + frete gratis',     'cq-loja-a',  'delivery', two, 'Centro',            null, 'DEZ', 45.00),
      ('cupom + taxa',             'cq-loja-a',  'delivery', one, 'Bairro Caro',       null, 'dez', 34.50),
      ('adicionais',               'cq-loja-a',  'delivery', with_addon, 'Centro',     null, null, 57.00),
      ('retirada',                 'cq-loja-a',  'pickup',   one, 'Bairro Caro',       null, 'DEZ', 22.50),
      ('por km',                   'cq-loja-km', 'delivery', one_k, 'Centro',          3.333, null, 33.33)
    ) v(name, slug, mode, items, neighborhood, km, coupon, expected)
  loop
    i := i + 1; total := total + 1;
    select * into q from public.quote_checkout(s.slug, s.mode, s.items, s.neighborhood, s.km, s.coupon);
    select public_id into o1 from public.create_order(s.slug, 'Ana', pg_temp.fone(), s.mode, 'pix', s.items, 'cq-' || i,
      '01001000', 'Rua Um', '1', null, s.neighborhood, 'Cidade', 'SP', null, null, null, s.km, s.coupon);
    select * into rec from public.orders where public_id = o1;
    if rec.total <> s.expected or q.total <> rec.total or q.delivery_fee <> rec.delivery_fee
       or q.subtotal <> rec.subtotal or q.discount_amount <> rec.discount_amount then
      fails := fails || format('%s: cotacao %s/%s, gravado %s/%s, esperado %s', s.name, q.delivery_fee, q.total,
        rec.delivery_fee, rec.total, s.expected);
    end if;
  end loop;

  total := total + 1;  -- mínimo do bairro aparece na cotação e vale no pedido
  select * into q from public.quote_checkout('cq-loja-a', 'delivery', one, 'Bairro Mínimo');
  if q.minimum_order_value <> 40 or q.item_subtotals <> array[25]::numeric[] then fails := fails || format('minimo do bairro: %s', q); end if;
  total := total + 1;
  begin
    perform public.create_order('cq-loja-a', 'Ana', pg_temp.fone(), 'delivery', 'pix', one, 'cq-min',
      '01001000', 'Rua Um', '1', null, 'Bairro Mínimo', 'Cidade', 'SP');
    fails := fails || 'aceitou abaixo do minimo do bairro'::text;
  exception when others then
    if sqlerrm <> 'below_minimum_order' then fails := fails || format('minimo: %s', sqlerrm); end if;
  end;

  total := total + 1;  -- loja com zonas e sem bairro digitado: taxa fica pendente, nunca um valor chutado
  select * into q from public.quote_checkout('cq-loja-a', 'delivery', one);
  if q.delivery_fee is not null or q.total <> 25 then fails := fails || format('taxa sem bairro: %s', q); end if;
  total := total + 1;  -- por km sem distância / fora do raio: mesmos erros do pedido
  begin
    perform public.quote_checkout('cq-loja-km', 'delivery', one_k, 'Centro');
    fails := fails || 'por km sem distancia'::text;
  exception when others then
    if sqlerrm <> 'invalid_distance' then fails := fails || format('distancia: %s', sqlerrm); end if;
  end;
  total := total + 1;
  begin
    perform public.quote_checkout('cq-loja-km', 'delivery', one_k, 'Centro', 11);
    fails := fails || 'fora do raio'::text;
  exception when others then
    if sqlerrm <> 'address_out_of_range' then fails := fails || format('raio: %s', sqlerrm); end if;
  end;

  -- ---------- promoção maior que o cupom ----------
  total := total + 1;
  insert into public.promotions (restaurant_id, name, discount_type, discount_value) values (r_a, 'Semana', 'percent', 20);
  select * into q from public.quote_checkout('cq-loja-a', 'delivery', one, 'Centro', null, 'DEZ');
  select public_id into o1 from public.create_order('cq-loja-a', 'Ana', pg_temp.fone(), 'delivery', 'pix', one, 'cq-promo',
    '01001000', 'Rua Um', '1', null, 'Centro', 'Cidade', 'SP', null, null, null, null, 'DEZ');
  select * into rec from public.orders where public_id = o1;
  if q.total <> 25 or q.total <> rec.total or q.promotion_name is distinct from 'Semana' then
    fails := fails || format('promocao: cotacao %s, gravado %s', q.total, rec.total);
  end if;
  delete from public.promotions where restaurant_id = r_a;

  -- ---------- fidelidade ----------
  total := total + 1;
  insert into public.loyalty_settings (restaurant_id, enabled, orders_required, reward_value, min_order_value)
    values (r_a, true, 2, 10, 0);
  for i in 1..2 loop
    select public_id into o1 from public.create_loyalty_order(token, false, 'cq-loja-a', 'Ana', pg_temp.fone(), 'pickup',
      'pix', one, 'cq-selo-' || i);
    update public.orders set status = 'picked_up' where public_id = o1;
  end loop;
  select * into q from public.quote_checkout('cq-loja-a', 'pickup', one, null, null, null, token, true);
  select * into rec from public.create_checkout_order(q.total, jsonb_build_object(
    'p_slug', 'cq-loja-a', 'p_customer_name', 'Ana', 'p_customer_phone', pg_temp.fone(), 'p_fulfillment_type', 'pickup',
    'p_payment_method', 'pix', 'p_items', one, 'p_idempotency_key', 'cq-premio'), token, true);
  if q.loyalty_discount <> 10 or q.total <> 15 or rec.total <> 15 or rec.differs then
    fails := fails || format('fidelidade: cotacao %s/%s, gravado %s', q.loyalty_discount, q.total, rec.total);
  end if;
  delete from public.loyalty_settings where restaurant_id = r_a;

  -- ---------- o total visto pelo cliente ----------
  base := jsonb_build_object('p_slug', 'cq-loja-a', 'p_customer_name', 'Bia', 'p_customer_phone', pg_temp.fone(),
    'p_fulfillment_type', 'delivery', 'p_payment_method', 'pix', 'p_items', one, 'p_idempotency_key', 'cq-visto',
    'p_delivery_zip', '01001000', 'p_delivery_street', ' Rua Dois ', 'p_delivery_number', '2',
    'p_delivery_neighborhood', 'Centro', 'p_delivery_city', 'Cidade', 'p_delivery_state', 'SP');
  select count(*) into n from public.orders where restaurant_id = r_a;
  i := n;
  total := total + 1;  -- preço mudou depois da cotação: nada gravado
  update public.products set price = 27 where id = prod_a;
  begin
    perform public.create_checkout_order(30, base);
    fails := fails || 'gravou total diferente do visto'::text;
  exception when others then
    if sqlerrm <> 'total_changed' then fails := fails || format('total mudou: %s', sqlerrm); end if;
  end;
  select count(*) into n from public.orders where restaurant_id = r_a;
  if n <> i then fails := fails || 'ficou pedido apos total_changed'::text; end if;
  total := total + 1;  -- confirmando o novo total, grava; repetir o mesmo envio não duplica nem acusa diferença
  select * into rec from public.create_checkout_order(32, base);
  o1 := rec.public_id;
  if rec.total <> 32 or rec.differs then fails := fails || format('confirmado: %s', rec); end if;
  total := total + 1;
  select * into rec from public.create_checkout_order(32, base);
  select count(*) into n from public.orders where restaurant_id = r_a;
  if rec.public_id <> o1 or rec.differs or n <> i + 1 then fails := fails || format('repeticao: %s %s', rec.differs, n); end if;
  total := total + 1;  -- mesma chave, agora para retirada: devolve o de entrega e avisa
  select * into rec from public.create_checkout_order(27, base || '{"p_fulfillment_type": "pickup"}');
  if rec.public_id <> o1 or rec.fulfillment_type <> 'delivery' or not rec.differs then
    fails := fails || format('troca para retirada: %s', rec);
  end if;
  total := total + 1;  -- mesma chave, outro endereço
  select * into rec from public.create_checkout_order(32, base || '{"p_delivery_number": "99"}');
  if rec.public_id <> o1 or not rec.differs then fails := fails || format('troca de endereco: %s', rec); end if;
  total := total + 1;  -- o total esperado não vaza para outro pedido da mesma transação
  perform public.create_order('cq-loja-a', 'Ana', pg_temp.fone(), 'pickup', 'pix', one, 'cq-depois');

  -- ---------- mesma chave: só a repetição igual passa como o mesmo pedido ----------
  insert into public.products (restaurant_id, name, price, category_id, display_order)
    values (r_a, 'outro prato', 27, cat_a, 2) returning id into prod_b;
  insert into public.addons (restaurant_id, addon_group_id, name, price, display_order)
    values (r_a, grp, 'bacon', 3.5, 2) returning id into add_b;
  full_items := jsonb_build_array(
    jsonb_build_object('product_id', prod_a, 'quantity', 1, 'addon_ids', jsonb_build_array(add_a), 'observation', 'sem cebola'),
    jsonb_build_object('product_id', prod_b, 'quantity', 2));
  full_order := jsonb_build_object('p_slug', 'cq-loja-a', 'p_customer_name', 'Caio', 'p_customer_phone', '11999990003',
    'p_fulfillment_type', 'delivery', 'p_payment_method', 'cash', 'p_items', full_items, 'p_idempotency_key', 'cq-itens',
    'p_delivery_zip', '01001000', 'p_delivery_street', 'Rua Três', 'p_delivery_number', '3', 'p_delivery_complement', 'casa 2',
    'p_delivery_neighborhood', 'Centro', 'p_delivery_city', 'Cidade', 'p_delivery_state', 'SP',
    'p_delivery_reference', 'portão azul', 'p_change_for', 100, 'p_observation', 'tocar a campainha');
  select * into rec from public.create_checkout_order(84.5, full_order);
  o1 := rec.public_id;
  total := total + 1;  -- repetição com espaços sobrando, campos vazios, linhas em outra ordem: é o mesmo pedido
  select * into rec from public.create_checkout_order(84.5, full_order || jsonb_build_object(
    'p_customer_name', '  Caio ', 'p_customer_phone', ' 11999990003 ', 'p_delivery_street', ' Rua Três ',
    'p_delivery_complement', 'casa 2  ', 'p_observation', ' tocar a campainha ', 'p_change_for', 100.00,
    'p_items', jsonb_build_array(full_items -> 1, (full_items -> 0) || '{"observation": " sem cebola "}')));
  if rec.public_id <> o1 or rec.differs then fails := fails || format('repeticao normalizada: %s', rec); end if;

  for k, v in
    select * from (values
      ('produto de mesmo preco', jsonb_build_object('p_items', jsonb_set(full_items, '{1,product_id}', to_jsonb(prod_a)))),
      ('quantidade',             jsonb_build_object('p_items', jsonb_set(full_items, '{1,quantity}', '1'))),
      ('adicional de mesmo preco', jsonb_build_object('p_items', jsonb_set(full_items, '{0,addon_ids}', jsonb_build_array(add_b)))),
      ('sem o adicional',        jsonb_build_object('p_items', jsonb_set(full_items, '{0,addon_ids}', '[]'))),
      ('observacao do item',     jsonb_build_object('p_items', jsonb_set(full_items, '{0,observation}', '"com cebola"'))),
      ('nome',                   '{"p_customer_name": "Caia"}'),
      ('telefone',               '{"p_customer_phone": "11999990004"}'),
      ('cep',                    '{"p_delivery_zip": "02002000"}'),
      ('rua',                    '{"p_delivery_street": "Rua Quatro"}'),
      ('complemento',            '{"p_delivery_complement": ""}'),
      ('referencia',             '{"p_delivery_reference": "portão verde"}'),
      ('cidade',                 '{"p_delivery_city": "Outra"}'),
      ('estado',                 '{"p_delivery_state": "RJ"}'),
      ('troco',                  '{"p_change_for": 200}'),
      ('observacao',             '{"p_observation": null}')
    ) t(name, change)
  loop
    total := total + 1;
    select * into rec from public.create_checkout_order(84.5, full_order || v);
    if rec.public_id <> o1 or not rec.differs then fails := fails || format('mesma chave, %s trocado: differs=%s', k, rec.differs); end if;
  end loop;

  -- ---------- mesa e retirada agendada: mesma cotação, mesma confirmação ----------
  insert into public.restaurant_tables (restaurant_id, label) values (r_a, 'M1') returning code into t_a;
  insert into public.restaurant_tables (restaurant_id, label) values (r_a, 'M2') returning code into t_b;
  insert into public.scheduling_settings (restaurant_id, enabled, slot_minutes, capacity, min_notice_minutes, max_days_ahead, kitchen_lead_minutes)
    values (r_a, true, 30, 20, 60, 2, 30);
  select slot_start into slot_a from public._scheduling_slots(r_a, now()) order by slot_start limit 1;
  select slot_start into slot_b from public._scheduling_slots(r_a, now()) order by slot_start offset 1 limit 1;
  select price into price0 from public.products where id = prod_a;
  full_items := jsonb_build_array(jsonb_build_object('product_id', prod_a, 'quantity', 2, 'addon_ids', jsonb_build_array(add_a)));
  mesa := jsonb_build_object('p_slug', 'cq-loja-a', 'p_table_code', t_a, 'p_customer_name', '', 'p_customer_phone', '',
    'p_fulfillment_type', 'dine_in', 'p_payment_method', 'tab', 'p_items', full_items, 'p_idempotency_key', 'cq-mesa');
  agenda := jsonb_build_object('p_slug', 'cq-loja-a', 'p_scheduled_for', slot_a, 'p_customer_name', 'Caio',
    'p_customer_phone', pg_temp.fone(), 'p_fulfillment_type', 'pickup', 'p_payment_method', 'card', 'p_items', full_items,
    'p_idempotency_key', 'cq-agenda');

  for k, base in select * from (values ('mesa', mesa), ('agendado', agenda)) t(name, body) loop
    select * into q from public.quote_checkout('cq-loja-a', base ->> 'p_fulfillment_type', full_items);
    t0 := q.total;
    update public.products set price = price0 + 1 where id = prod_a;
    total := total + 1;  -- preço mudou depois da tela: nada é criado
    select count(*) into n from public.orders where restaurant_id = r_a;
    begin
      perform public.create_checkout_order(t0, base);
      fails := fails || format('%s: criou com total antigo', k);
    exception when others then if sqlerrm <> 'total_changed' then fails := fails || format('%s: %s', k, sqlerrm); end if; end;
    if (select count(*) from public.orders where restaurant_id = r_a) <> n then fails := fails || format('%s: gravou mesmo recusando', k); end if;

    total := total + 1;  -- com o novo total confirmado: gravado = cotado
    select * into q from public.quote_checkout('cq-loja-a', base ->> 'p_fulfillment_type', full_items);
    select * into rec from public.create_checkout_order(q.total, base);
    if q.total = t0 or rec.total <> q.total or q.delivery_fee <> 0 or rec.differs
       or rec.fulfillment_type <> base ->> 'p_fulfillment_type' then
      fails := fails || format('%s: cotado %s, gravado %s', k, q.total, rec);
    end if;
    o1 := rec.public_id;

    total := total + 1;  -- repetir o mesmo envio
    select * into rec from public.create_checkout_order(q.total, base);
    if rec.public_id <> o1 or rec.differs then fails := fails || format('%s: repeticao %s', k, rec); end if;

    total := total + 1;  -- mesma chave com outra quantidade
    select * into rec from public.create_checkout_order(q.total, jsonb_set(base, '{p_items,0,quantity}', '1'));
    if rec.public_id <> o1 or not rec.differs then fails := fails || format('%s: itens trocados %s', k, rec.differs); end if;

    total := total + 1;  -- mesma chave em outra mesa / outro horário
    select * into rec from public.create_checkout_order(q.total, base ||
      case when k = 'mesa' then jsonb_build_object('p_table_code', t_b) else jsonb_build_object('p_scheduled_for', slot_b) end);
    if rec.public_id <> o1 or not rec.differs then fails := fails || format('%s: destino trocado %s', k, rec.differs); end if;
    update public.products set price = price0 where id = prod_a;
  end loop;

  -- ---------- vitrine: há bairro com taxa própria? ----------
  total := total + 1;
  if public.has_neighborhood_delivery_fee('cq-loja-a') is not true then fails := fails || 'loja com bairros'::text; end if;
  total := total + 1;
  if public.has_neighborhood_delivery_fee('cq-loja-km') is not false then fails := fails || 'loja sem bairros'::text; end if;
  total := total + 1;  -- bairro desativado não conta
  update public.delivery_zones set is_active = false where restaurant_id = r_a;
  if public.has_neighborhood_delivery_fee('cq-loja-a') is not false then fails := fails || 'bairro desativado'::text; end if;

  -- ---------- permissões e só leitura ----------
  total := total + 1;
  if exists (
    select 1 from unnest(array[
      'public.quote_checkout(text, text, jsonb, text, numeric, text, text, boolean)',
      'public.create_checkout_order(numeric, jsonb, text, boolean)',
      'public._delivery_charge(uuid, text, numeric, numeric)',
      'public._checkout_order_differs(uuid, jsonb, numeric)',
      'public.has_neighborhood_delivery_fee(text)']) f, unnest(array['anon', 'authenticated']) who
    where has_function_privilege(who, f, 'EXECUTE')
  ) or not has_function_privilege('service_role', 'public.quote_checkout(text, text, jsonb, text, numeric, text, text, boolean)', 'EXECUTE')
  then
    fails := fails || 'permissoes'::text;
  end if;
  total := total + 1;  -- STABLE: o Postgres recusa escrita dentro dela
  select count(*) into n from pg_proc where pronamespace = 'public'::regnamespace
    and proname in ('quote_checkout', '_delivery_charge') and provolatile = 's';
  if n <> 2 then fails := fails || 'cotacao nao e somente leitura'::text; end if;

  if cardinality(fails) > 0 then
    raise exception 'FALHOU (% de %): %', cardinality(fails), total, array_to_string(fails, ' | ');
  end if;
  raise exception 'RESULTADO: OK | % verificacoes', total;
end $$;
