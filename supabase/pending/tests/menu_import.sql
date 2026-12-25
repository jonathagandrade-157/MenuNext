-- MenuNext — JON-199: cardápio por planilha (pendente 20261227000000).
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".

create function pg_temp.entrar(u uuid) returns void language sql as
  $f$ select set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true) $f$;
-- retrato do cardápio de uma loja, para comparar antes e depois
create function pg_temp.retrato(r uuid) returns text language sql as $f$
  select concat_ws('|',
    (select string_agg(format('%s:%s:%s', name, display_order, is_active), ',' order by display_order) from public.categories where restaurant_id = r),
    (select string_agg(format('%s:%s:%s:%s', p.name, p.price, c.name, coalesce(p.description, '')), ',' order by p.name, c.name)
       from public.products p join public.categories c on c.id = p.category_id where p.restaurant_id = r),
    (select string_agg(format('%s:%s:%s', name, min_selections, max_selections), ',' order by name) from public.addon_groups where restaurant_id = r),
    (select string_agg(format('%s:%s', name, price), ',' order by name) from public.addons where restaurant_id = r),
    (select count(*) from public.product_addon_groups where restaurant_id = r))
$f$;

do $$
declare
  u_owner_a uuid := gen_random_uuid();
  u_staff_a uuid := gen_random_uuid();
  u_owner_b uuid := gen_random_uuid();
  r_a uuid; r_b uuid; cat_b uuid; p1 uuid; res jsonb; dry jsonb; n bigint; antes text; depois_b text; st text;
  menu jsonb := '[
    {"line":2,"category":"Lanches","name":"X-Salada","description":"Pão e carne","price":19.9,
     "groups":[{"name":"Extras","items":[{"name":"Bacon","price":3.5},{"name":"Queijo","price":2}]}]},
    {"line":4,"category":"Lanches","name":"X-Burger","description":null,"price":17,
     "groups":[{"name":"extras","items":[{"name":"Bacon","price":3.5},{"name":"Queijo","price":2}]}]},
    {"line":5,"category":"Bebidas","name":"Suco","price":8,"groups":[]}
  ]';
  fails text[] := '{}'; total int := 0;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_owner_a, 'owner-a@mi.test', jsonb_build_object('name','Dona A','phone','11999995811','document','98765432100')),
    (u_staff_a, 'staff-a@mi.test', jsonb_build_object('name','Equipe A','phone','11999995812','document','13579246828')),
    (u_owner_b, 'owner-b@mi.test', jsonb_build_object('name','Dono B','phone','11999995813','document','11144477735'));
  update public.profiles set trial_ends_at = now() + interval '30 days' where user_id in (u_owner_a, u_owner_b);
  insert into public.restaurants (name, slug) values ('Plan A', 'mi-loja-a') returning id into r_a;
  insert into public.restaurants (name, slug) values ('Plan B', 'mi-loja-b') returning id into r_b;
  insert into public.restaurant_members (restaurant_id, user_id, role) values
    (r_a, u_owner_a, 'OWNER'), (r_a, u_staff_a, 'STAFF'), (r_b, u_owner_b, 'OWNER');
  insert into public.categories (restaurant_id, name, display_order) values (r_b, 'Lanches', 1) returning id into cat_b;
  insert into public.products (restaurant_id, category_id, name, price, display_order) values (r_b, cat_b, 'X-Salada', 99, 1);
  depois_b := pg_temp.retrato(r_b);

  -- quem pode: só o dono da própria loja
  foreach st in array array[u_staff_a::text, u_owner_b::text] loop
    perform pg_temp.entrar(st::uuid);
    set local role authenticated;
    total := total + 1;
    begin perform public.import_menu(r_a, menu, false); fails := fails || 'quem nao e dono importou'::text;
    exception when others then if sqlerrm <> 'not_authorized' then fails := fails || sqlerrm; end if; end;
    reset role;
  end loop;

  perform pg_temp.entrar(u_owner_a);
  set local role authenticated;
  dry := public.import_menu(r_a, menu);
  total := total + 1;
  reset role;
  select (select count(*) from public.categories where restaurant_id = r_a) + (select count(*) from public.products where restaurant_id = r_a)
       + (select count(*) from public.addon_groups where restaurant_id = r_a) into n;
  if n <> 0 then fails := fails || format('o ensaio gravou %s linhas', n); end if;

  set local role authenticated;
  res := public.import_menu(r_a, menu, false);
  reset role;
  total := total + 1;
  if res <> dry then fails := fails || format('previa difere da gravacao: %s / %s', dry, res); end if;
  total := total + 1;
  if jsonb_array_length(res->'created') <> 3 or res->>'categories' <> '2' or res->>'groups' <> '1' or res->>'addons' <> '2'
     or jsonb_array_length(res->'missing_groups') <> 0
     or jsonb_array_length(res->'reused_groups') <> 0 then
    fails := fails || format('contagens: %s', res);
  end if;
  total := total + 1;
  antes := pg_temp.retrato(r_a);
  if antes <> 'Lanches:1:t,Bebidas:2:t|Suco:8.00:Bebidas:,X-Burger:17.00:Lanches:,X-Salada:19.90:Lanches:Pão e carne|Extras:0:2|Bacon:3.50,Queijo:2.00|2' then
    fails := fails || format('cardapio: %s', antes);
  end if;

  -- reenviar não duplica
  set local role authenticated;
  res := public.import_menu(r_a, menu, false);
  reset role;
  total := total + 1;
  if jsonb_array_length(res->'created') <> 0 or jsonb_array_length(res->'existing') <> 3 or pg_temp.retrato(r_a) <> antes then
    fails := fails || format('reenvio mudou algo: %s', res);
  end if;

  -- grupo citado sem lista e que a loja não tem: o produto fica inteiro de fora (nem a categoria é criada)...
  set local role authenticated;
  res := public.import_menu(r_a, '[{"line":2,"category":"Porções","name":"Fritas","price":9,"groups":[{"name":"Molhos","items":[]}]},
    {"line":3,"category":"Bebidas","name":"Suco","price":8,"groups":[]}]', false);
  reset role;
  total := total + 1;
  if jsonb_array_length(res->'created') <> 0 or res->>'categories' <> '0' or pg_temp.retrato(r_a) <> antes
     or res->'missing_groups' <> '[{"line": 2, "name": "Fritas", "group": "Molhos"}]' then
    fails := fails || format('produto incompleto entrou: %s', res);
  end if;
  -- ...e, com a lista corrigida no mesmo arquivo, entra completo e uma vez só
  set local role authenticated;
  res := public.import_menu(r_a, '[{"line":2,"category":"Porções","name":"Fritas","price":9,
     "groups":[{"name":"Molhos","items":[{"name":"Ovo","price":2},{"name":"Bacon","price":3}]}]},
    {"line":3,"category":"Bebidas","name":"Suco","price":8,"groups":[]}]', false);
  reset role;
  total := total + 1;
  if jsonb_array_length(res->'created') <> 1 or res->>'categories' <> '1' or res->>'groups' <> '1' or res->>'addons' <> '2' then
    fails := fails || format('reenvio corrigido: %s', res);
  end if;
  antes := pg_temp.retrato(r_a);
  set local role authenticated;
  res := public.import_menu(r_a, '[{"line":2,"category":"Porções","name":"Fritas","price":9,
     "groups":[{"name":"Molhos","items":[{"name":"Ovo","price":2},{"name":"Bacon","price":3}]}]}]', false);
  reset role;
  total := total + 1;
  if jsonb_array_length(res->'created') <> 0 or pg_temp.retrato(r_a) <> antes then fails := fails || format('duplicou: %s', res); end if;

  -- ajuste manual (preço, nome, categoria, adicional removido) continua como ficou
  select id into p1 from public.products where restaurant_id = r_a and name = 'X-Salada';
  update public.products set price = 25, name = 'X-Salada da casa',
         category_id = (select id from public.categories where restaurant_id = r_a and name = 'Bebidas'), display_order = 9 where id = p1;
  update public.products set price = 99 where restaurant_id = r_a and name = 'Suco';
  update public.categories set name = 'Sanduíches' where restaurant_id = r_a and name = 'Lanches';
  delete from public.addons where restaurant_id = r_a and name = 'Queijo';
  antes := pg_temp.retrato(r_a);
  set local role authenticated;
  res := public.import_menu(r_a, menu, false);
  reset role;
  total := total + 1;
  if jsonb_array_length(res->'created') <> 0 or pg_temp.retrato(r_a) <> antes then
    fails := fails || format('reenvio desfez ajuste manual: %s', res);
  end if;

  -- cadastrado à mão com o mesmo nome e categoria também conta como existente; grupo existente é usado como está
  set local role authenticated;
  res := public.import_menu(r_a, '[{"line":2,"category":" sanduíches ","name":"x-burger","price":1,"groups":[]},
    {"line":3,"category":"Sanduíches","name":"X-Novo","price":22,"groups":[{"name":"Extras","items":[{"name":"Outro","price":1}]}]}]', false);
  reset role;
  total := total + 1;
  if jsonb_array_length(res->'created') <> 1 or jsonb_array_length(res->'existing') <> 1 or res->>'categories' <> '0'
     or res->>'addons' <> '0' or res->'reused_groups' <> '["Extras"]' then
    fails := fails || format('grupo/produto existente: %s', res);
  end if;

  -- espaço repetido no nome cadastrado à mão não vira outro item
  update public.products set name = 'X-Novo   especial' where restaurant_id = r_a and name = 'X-Novo';
  update public.categories set name = 'Bebidas  geladas' where restaurant_id = r_a and name = 'Bebidas';
  antes := pg_temp.retrato(r_a);
  set local role authenticated;
  res := public.import_menu(r_a, '[{"line":2,"category":"Sanduíches","name":"x-novo especial","price":1,"groups":[]},
    {"line":3,"category":"bebidas geladas","name":"Água","price":4,"groups":[]}]');
  reset role;
  total := total + 1;
  if jsonb_array_length(res->'existing') <> 1 or res->>'categories' <> '0' then fails := fails || format('espacos: %s', res); end if;

  -- falha no meio não deixa metade: a segunda linha é inválida
  antes := pg_temp.retrato(r_a);
  set local role authenticated;
  total := total + 1;
  begin
    perform public.import_menu(r_a, '[{"line":2,"category":"Nova","name":"Bom","price":5,"groups":[{"name":"G","items":[{"name":"i","price":1}]}]},
      {"line":3,"category":"Nova","name":"Ruim","price":0,"groups":[]}]', false);
    fails := fails || 'aceitou preco zero'::text;
  exception when check_violation then null; end;
  total := total + 1;
  begin perform public.import_menu(r_a, '{"line":1}', false); fails := fails || 'aceitou formato errado'::text;
  exception when others then if sqlerrm <> 'invalid_menu' then fails := fails || sqlerrm; end if; end;
  total := total + 1;
  begin perform count(*) from public.menu_import_keys; fails := fails || 'leu as chaves direto'::text;
  exception when insufficient_privilege then null; end;
  reset role;
  total := total + 1;
  if pg_temp.retrato(r_a) <> antes then fails := fails || 'ficou metade do cardapio'::text; end if;

  -- produto apagado pode voltar pela planilha
  delete from public.products where id = p1;
  set local role authenticated;
  res := public.import_menu(r_a, menu);
  reset role;
  total := total + 1;
  if jsonb_array_length(res->'created') <> 1 or res->'created'->0->>'name' <> 'X-Salada' then
    fails := fails || format('apagado: %s', res);
  end if;

  total := total + 1;
  if pg_temp.retrato(r_b) <> depois_b then fails := fails || 'mexeu na outra loja'::text; end if;
  total := total + 1;
  if has_function_privilege('anon', 'public.import_menu(uuid,jsonb,boolean)', 'EXECUTE')
     or has_table_privilege('authenticated', 'public.menu_import_keys', 'SELECT') then
    fails := fails || 'importacao aberta'::text;
  end if;

  if cardinality(fails) = 0 then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  end if;
  raise exception 'RESULTADO: FALHOU (%) | % verificacoes | %', cardinality(fails), total, array_to_string(fails, ' ## ');
end $$;
