-- MenuNext — JON-221: consulta de entrega da vitrine (pendente 20261228000000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".

do $$
declare
  u_owner uuid := gen_random_uuid();
  r_a uuid; r_k uuid; cat_a uuid; cat_k uuid; prod_a uuid; prod_k uuid;
  s record; q record; c record; i int := 0; total int := 0; fails text[] := '{}'; got text; n bigint;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_owner, 'owner@dl.test', jsonb_build_object('name','Dona C','phone','11999995833','document','98765432100'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id = u_owner;
  insert into public.restaurants (name, slug) values ('Consulta A', 'dl-loja-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Consulta KM', 'dl-loja-km') returning id into r_k;
  insert into public.restaurant_members (restaurant_id, user_id, role) values (r_a, u_owner, 'OWNER'), (r_k, u_owner, 'OWNER');
  update public.restaurants set onboarding_completed = true, status = 'active', service_delivery = true,
         delivery_fee = 5, minimum_order_value = 20, free_delivery_threshold = 45 where id = r_a;
  update public.restaurants set onboarding_completed = true, status = 'active', service_delivery = true,
         delivery_fee = 2.5, delivery_fee_method = 'per_km', delivery_radius_km = 10 where id = r_k;
  insert into public.categories (restaurant_id, name, display_order) values (r_a, 'cat', 1) returning id into cat_a;
  insert into public.categories (restaurant_id, name, display_order) values (r_k, 'cat', 1) returning id into cat_k;
  insert into public.products (restaurant_id, name, price, category_id, display_order) values (r_a, 'prato', 25, cat_a, 1) returning id into prod_a;
  insert into public.products (restaurant_id, name, price, category_id, display_order) values (r_k, 'prato', 25, cat_k, 1) returning id into prod_k;
  insert into public.delivery_zones (restaurant_id, neighborhood, delivery_fee, minimum_order_value, is_active) values
    (r_a, 'Bairro Caro', 12, null, true), (r_a, 'Bairro Mínimo', 8, 40, true), (r_a, 'Desligado', 99, 99, false),
    (r_k, 'Com taxa', 7, null, true);

  -- consulta sem sacola = o que a cotação com um item (abaixo do frete grátis) devolve para o mesmo endereço
  for s in
    select * from (values
      ('dl-loja-a',  'Centro',        null::numeric),
      ('dl-loja-a',  '  BAIRRO CARO ', null),
      ('dl-loja-a',  'Bairro Mínimo', null),
      ('dl-loja-a',  'Desligado',     null),
      ('dl-loja-km', 'Centro',        3.333),
      ('dl-loja-km', 'Centro',        10),
      ('dl-loja-km', 'Com taxa',      null)
    ) v(slug, neighborhood, km)
  loop
    i := i + 1; total := total + 1;
    select * into q from public.quote_delivery(s.slug, s.neighborhood, s.km);
    select * into c from public.quote_checkout(s.slug, 'delivery',
      jsonb_build_array(jsonb_build_object('product_id', case when s.slug = 'dl-loja-a' then prod_a else prod_k end, 'quantity', 1)),
      s.neighborhood, s.km);
    if q.delivery_fee is distinct from c.delivery_fee or q.minimum_order_value is distinct from c.minimum_order_value
       or q.to_agree is distinct from c.fee_to_agree then
      fails := fails || format('caso %s: consulta %s/%s cotacao %s/%s', i, q.delivery_fee, q.minimum_order_value, c.delivery_fee, c.minimum_order_value);
    end if;
  end loop;

  total := total + 1;
  select * into q from public.quote_delivery('dl-loja-a', 'Centro', null);
  if q.free_delivery_threshold is distinct from 45 or q.delivery_fee <> 5 then fails := fails || 'condicao do frete gratis'::text; end if;

  -- divisa do raio: igual entra, um pouco acima fica de fora; sem distância pede o endereço; bairro vazio recusa
  for s in
    select * from (values
      ('dl-loja-km', 'Centro', 10.001::numeric, 'address_out_of_range'),
      ('dl-loja-km', 'Centro', null,            'invalid_distance'),
      ('dl-loja-km', '  ',     1,               'invalid_neighborhood'),
      ('nao-existe', 'Centro', null,            'restaurant_unavailable')
    ) v(slug, neighborhood, km, erro)
  loop
    total := total + 1;
    begin
      perform * from public.quote_delivery(s.slug, s.neighborhood, s.km);
      got := 'sem erro';
    exception when others then got := sqlerrm; end;
    if got <> s.erro then fails := fails || format('%s: veio %s', s.erro, got); end if;
  end loop;

  total := total + 1;
  update public.restaurants set service_delivery = false where id = r_a;
  begin
    perform * from public.quote_delivery('dl-loja-a', 'Centro', null);
    fails := fails || 'loja sem entrega respondeu'::text;
  exception when others then null; end;

  -- só o servidor do app chama
  total := total + 1;
  select count(*) into n from unnest(array['anon','authenticated']) r
   where has_function_privilege(r, 'public.quote_delivery(text,text,numeric)', 'execute');
  if n <> 0 or not has_function_privilege('service_role', 'public.quote_delivery(text,text,numeric)', 'execute') then
    fails := fails || 'permissao de execucao'::text;
  end if;

  if array_length(fails, 1) is null then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  end if;
  raise exception 'RESULTADO: FALHOU (%) | % verificacoes | %', array_length(fails, 1), total, array_to_string(fails, ' ## ');
end $$;
