-- MenuNext — JON-118, controles 4, 7 e 8: quem lê, grava e chama o quê, por papel e por loja.
--
-- ATENÇÃO — RODE SÓ EM BANCO ISOLADO. Tudo numa transação que SEMPRE termina com `raise exception`.
-- Resultado: "RESULTADO: OK | N verificacoes" ou "FALHOU".
--
-- Como funciona: uma loja A com pelo menos uma linha em CADA tabela da loja e uma loja B. Cada tabela e cada função
-- exposta (anon ou authenticated) é exercida por cada pessoa com os identificadores da loja A, e o efeito é desfeito.
-- A lista vem do catálogo: tabela ou função nova sem classificação aqui faz o teste falhar.
--
-- Pessoas: anon | avulso (logado sem loja) | dono_b e equipe_b (outra loja) | master | equipe_a (STAFF) | dono_a (OWNER)

-- executa `q` como a pessoa, mede se os dados da loja A mudaram e DESFAZ tudo
create function pg_temp.retrato(loja uuid) returns text language plpgsql as $f$
declare t record; h text; tudo text := '';
begin
  for t in select c.relname,
                  exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'restaurant_id' and not a.attisdropped) as da_loja
             from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname <> 'rate_limits'
            order by 1
  loop
    execute format('select coalesce(string_agg(x, %L order by x), %L) from (select md5(to_jsonb(r)::text) as x from public.%I r %s) s',
                   '', '', t.relname, case when t.da_loja then format('where r.restaurant_id = %L', loja) when t.relname = 'restaurants' then format('where r.id = %L', loja) else '' end) into h;
    tudo := tudo || t.relname || ':' || md5(h) || ';';
  end loop;
  return tudo;
end $f$;

create function pg_temp.tenta(uid uuid, q text, loja uuid, out situacao text, out saida text, out mudou boolean)
language plpgsql as $f$
declare antes text := pg_temp.retrato(loja); n bigint;
begin
  begin
    if uid is null then
      perform set_config('request.jwt.claims', '{"role":"anon"}', true);
      set local role anon;
    else
      perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
      set local role authenticated;
    end if;
    execute q into saida;
    get diagnostics n = row_count;
    reset role;
    situacao := 'ok';
    mudou := pg_temp.retrato(loja) is distinct from antes;
    raise exception 'desfazer' using errcode = 'UT001';
  exception
    when sqlstate 'UT001' then null;
    when syntax_error then raise; -- comando mal escrito nunca conta como recusa
    when others then
      situacao := 'ERRO ' || sqlstate || ' ' || sqlerrm; saida := null; mudou := false;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
end $f$;

do $$
declare
  dono_a uuid := gen_random_uuid(); equipe_a uuid := gen_random_uuid(); dono_b uuid := gen_random_uuid();
  equipe_b uuid := gen_random_uuid(); avulso uuid := gen_random_uuid(); master uuid := gen_random_uuid();
  loja uuid := gen_random_uuid(); loja_b uuid := gen_random_uuid();
  cat uuid := gen_random_uuid(); prod uuid := gen_random_uuid(); prod2 uuid := gen_random_uuid();
  grp uuid := gen_random_uuid(); addon uuid := gen_random_uuid(); pag uuid := gen_random_uuid(); img uuid := gen_random_uuid();
  combo uuid := gen_random_uuid(); item_combo uuid := gen_random_uuid(); sessao uuid := gen_random_uuid();
  pedido uuid := gen_random_uuid(); entrega uuid := gen_random_uuid(); cozinha uuid := gen_random_uuid();
  item uuid := gen_random_uuid(); mesa uuid := gen_random_uuid(); conta uuid := gen_random_uuid();
  membro uuid := gen_random_uuid(); convite uuid := gen_random_uuid(); token uuid := gen_random_uuid();
  plano uuid := gen_random_uuid(); assinatura uuid := gen_random_uuid(); cartao uuid := gen_random_uuid();
  slug text := 'ca-loja-a';
  pessoas text[] := array['anon', 'avulso', 'dono_b', 'equipe_b', 'master', 'equipe_a', 'dono_a'];
  ids uuid[];
  p text; u uuid; t record; f record; r record; linha jsonb; q text; marcas text;
  quem_le text[]; quem_altera text[]; quem_apaga text[]; quem_insere text[];
  esperado jsonb; obtido jsonb; classe text; chamada text; permitidos text[]; erro_ok text; v text;
  fails text[] := '{}'; total int := 0;
  catalogo jsonb := '{}';
  coluna text;
  colunas text;
  colunas_concedidas constant text := 'profiles authenticated UPDATE: name,phone; restaurants authenticated UPDATE: address_city,address_complement,address_neighborhood,address_number,address_state,address_street,address_zip,bio,contact_email,contact_whatsapp,cover_path,delivery_fee,delivery_fee_method,delivery_radius_km,estimated_delivery_max_minutes,estimated_delivery_min_minutes,free_delivery_threshold,latitude,logo_path,longitude,minimum_order_value,name,onboarding_completed,onboarding_step,payment_card,payment_cash,payment_pix,payment_pix_city,payment_pix_holder_name,payment_pix_key,payment_pix_key_type,service_delivery,service_pickup,slug,status,theme_primary_color';
  -- T: todos (vitrine) | L: qualquer pessoa logada | M: membros da loja | D: dono | X: master | vazio: só o servidor
  -- donos / equipes: funções que agem sobre a própria loja de quem chama
  grupos constant jsonb := '{"T": "anon avulso dono_b equipe_b master equipe_a dono_a", "L": "avulso dono_b equipe_b master equipe_a dono_a",
    "M": "equipe_a dono_a", "D": "dono_a", "X": "master", "donos": "dono_b dono_a", "equipes": "dono_b equipe_b equipe_a dono_a"}';
begin
  -- tabela: [ler, alterar, apagar, inserir] linhas da loja A
  esperado := '{
    "addon_groups": ["T", "D", "D", "D"],
    "addons": ["T", "M", "D", "D"],
    "asaas_webhook_events": ["", "", "", ""],
    "audit_log": ["", "", "", ""],
    "billing_payments": ["", "", "", ""],
    "billing_settings": ["", "", "", ""],
    "billing_subscriptions": ["", "", "", ""],
    "business_hours": ["T", "D", "D", "D"],
    "cart_optouts": ["", "", "", ""],
    "cart_reminders": ["", "", "", ""],
    "cash_cancellations": ["", "", "", ""],
    "cash_movements": ["", "", "", ""],
    "cash_sessions": ["", "", "", ""],
    "categories": ["T", "D", "D", "D"],
    "category_half_rules": ["T", "D", "D", "D"],
    "combo_items": ["T", "D", "D", "D"],
    "combos": ["T", "D", "D", "D"],
    "coupons": ["M", "D", "D", "D"],
    "courier_runs": ["M", "", "", ""],
    "customer_notes": ["D", "", "", "D"],
    "delivery_zones": ["M", "D", "D", "D"],
    "funnel_events": ["", "", "", ""],
    "ifood_events": ["", "", "", ""],
    "ifood_merchants": ["", "", "", ""],
    "ifood_orders": ["", "", "", ""],
    "loyalty_cards": ["", "", "", ""],
    "loyalty_settings": ["M", "", "", ""],
    "menu_import_keys": ["", "", "", ""],
    "onboarding_progress": ["M", "D", "", ""],
    "order_counters": ["", "", "", ""],
    "order_item_addons": ["M", "", "", ""],
    "order_items": ["M", "", "", ""],
    "order_payments": ["M", "", "", ""],
    "order_reviews": ["D", "", "", ""],
    "order_status_history": ["M", "", "", ""],
    "orders": ["M", "", "", ""],
    "payment_events": ["", "", "", ""],
    "plans": ["L", "X", "X", "X"],
    "platform_settings": ["L", "", "", ""],
    "product_addon_groups": ["T", "D", "D", "D"],
    "product_costs": ["M", "", "", ""],
    "product_images": ["T", "D", "D", "D"],
    "products": ["T", "M", "D", "D"],
    "profiles": ["D", "D", "", ""],
    "promotions": ["M", "D", "D", "D"],
    "rate_limits": ["", "", "", ""],
    "restaurant_banners": ["T", "D", "", "D"],
    "restaurant_delays": ["M", "", "", ""],
    "restaurant_features": ["", "", "", ""],
    "restaurant_invites": ["D", "", "", ""],
    "restaurant_members": ["M", "", "", ""],
    "restaurant_tables": ["M", "", "", ""],
    "restaurants": ["D", "D", "", ""],
    "scheduling_settings": ["M", "", "", ""],
    "table_bills": ["M", "", "", ""],
    "trial_extensions": ["", "", "", ""],
    "whatsapp_notices": ["", "", "", ""]
  }';
  ids := array[null, avulso, dono_b, equipe_b, master, equipe_a, dono_a];
  -- ---------- cenário (sem gatilhos: as linhas entram como estão) ----------
  set local session_replication_role = replica;
  insert into auth.users (id, email, raw_user_meta_data)
  select u2, format('ca-%s@%s.test', n2, case when n2 like '%-a' then 'marcaa' else 'outra' end), '{}' from unnest(array[dono_a, equipe_a, dono_b, equipe_b, avulso, master],
    array['dono-a', 'equipe-a', 'dono-b', 'equipe-b', 'avulso', 'master']) as x(u2, n2);
  insert into public.profiles (user_id, name, phone, trial_status, trial_started_at, trial_ends_at, is_master)
  select u2, case when n2 like '%-a' then 'marcaA ' else '' end || n2, '11999990000', 'active', now(), now() + interval '30 days', u2 = master
    from unnest(array[dono_a, equipe_a, dono_b, equipe_b, avulso, master],
                array['dono-a', 'equipe-a', 'dono-b', 'equipe-b', 'avulso', 'master']) as x(u2, n2);
  insert into public.restaurants (id, name, slug, status, onboarding_completed, service_pickup, service_delivery, payment_cash)
  values (loja, 'marcaA loja', slug, 'active', true, true, true, true), (loja_b, 'Loja B', 'ca-loja-b', 'active', true, true, true, true);
  insert into public.restaurant_members (id, restaurant_id, user_id, role) values
    (gen_random_uuid(), loja, dono_a, 'OWNER'), (membro, loja, equipe_a, 'STAFF'),
    (gen_random_uuid(), loja_b, dono_b, 'OWNER'), (gen_random_uuid(), loja_b, equipe_b, 'STAFF');
  insert into public.onboarding_progress (restaurant_id) values (loja);
  insert into public.order_counters (restaurant_id, last_order_number) values (loja, 3);
  insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order)
  select r2, d, '00:00', '00:00', 1 from unnest(array[loja, loja_b]) r2, generate_series(0, 6) d;
  insert into public.categories (id, restaurant_id, name, display_order) values (cat, loja, 'marcaA categoria', 1);
  insert into public.category_half_rules (category_id, restaurant_id, max_flavors, price_rule) values (cat, loja, 2, 'highest');
  insert into public.products (id, restaurant_id, category_id, name, price, display_order) values
    (prod, loja, cat, 'marcaA produto', 20, 1), (prod2, loja, cat, 'marcaA produto 2', 10, 2);
  insert into public.product_costs (product_id, restaurant_id, cost) values (prod, loja, 7);
  insert into public.product_images (id, restaurant_id, product_id, storage_path, display_order)
  values (img, loja, prod, loja || '/' || prod || '/marcaA.jpg', 1);
  insert into public.addon_groups (id, restaurant_id, name, display_order) values (grp, loja, 'marcaA grupo', 1);
  insert into public.addons (id, restaurant_id, addon_group_id, name, price, display_order) values (addon, loja, grp, 'marcaA extra', 2, 1);
  insert into public.product_addon_groups (id, restaurant_id, product_id, addon_group_id, display_order) values (pag, loja, prod, grp, 1);
  insert into public.combos (id, restaurant_id, name, price, display_order) values (combo, loja, 'marcaA combo', 25, 1);
  insert into public.combo_items (id, restaurant_id, combo_id, product_id, display_order) values (item_combo, loja, combo, prod, 1);
  insert into public.coupons (restaurant_id, code, discount_type, discount_value) values (loja, 'MARCAA', 'percent', 10);
  insert into public.promotions (restaurant_id, name, discount_type, discount_value) values (loja, 'marcaA promo', 'percent', 5);
  insert into public.delivery_zones (restaurant_id, neighborhood, delivery_fee) values (loja, 'marcaA bairro', 5);
  insert into public.restaurant_banners (restaurant_id, is_enabled, message) values (loja, true, 'marcaA faixa');
  insert into public.restaurant_delays (restaurant_id, extra_minutes, expires_at) values (loja, 10, now() + interval '1 hour');
  insert into public.restaurant_features (restaurant_id, feature, enabled, updated_by) values (loja, 'cart_reminders', true, master);
  insert into public.restaurant_invites (id, restaurant_id, email, invited_by, token) values (convite, loja, 'convidado@marcaa.test', dono_a, token);
  insert into public.customer_notes (restaurant_id, customer_phone, note, created_by) values (loja, '11988887777', 'marcaA nota', dono_a);
  insert into public.cash_sessions (id, restaurant_id, opened_by, opening_amount) values (sessao, loja, dono_a, 100);
  insert into public.cash_movements (restaurant_id, session_id, kind, amount, reason) values (loja, sessao, 'supply', 10, 'marcaA troco');
  insert into public.orders (id, restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key, status)
  values (pedido, loja, 1, 'marcaA cliente', '11988887777', 'pickup', 'pix', 20, 20, 'ca-1', 'received'),
         (cozinha, loja, 3, 'marcaA cozinha', '11988887777', 'pickup', 'pix', 20, 20, 'ca-3', 'preparing');
  insert into public.orders (id, restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key, status, delivery_street, delivery_number, delivery_neighborhood, delivery_city)
  values (entrega, loja, 2, 'marcaA entrega', '11988887777', 'delivery', 'pix', 20, 20, 'ca-2', 'ready', 'marcaA rua', '1', 'marcaA bairro', 'marcaA cidade');
  insert into public.order_items (id, restaurant_id, order_id, product_id, product_name, unit_price, quantity, subtotal, station)
  values (item, loja, pedido, prod, 'marcaA produto', 20, 1, 20, null),
         (gen_random_uuid(), loja, cozinha, prod, 'marcaA produto', 20, 1, 20, 'kitchen');
  insert into public.order_item_addons (restaurant_id, order_item_id, addon_name, unit_price, subtotal) values (loja, item, 'marcaA extra', 2, 2);
  insert into public.order_status_history (restaurant_id, order_id, from_status, to_status) values (loja, pedido, 'received', 'confirmed');
  insert into public.order_payments (restaurant_id, order_id, provider, provider_ref, amount, status) values (loja, pedido, 'simulado', 'marcaA-ref', 20, 'pending');
  insert into public.order_reviews (order_id, restaurant_id, rating, comment) values (pedido, loja, 5, 'marcaA boa');
  insert into public.whatsapp_notices (order_id, status) values (pedido, 'ready');
  insert into public.cash_cancellations (restaurant_id, session_id, order_id, amount, payment_method, after_close) values (loja, sessao, pedido, 20, 'pix', false);
  insert into public.courier_runs (restaurant_id, courier_name) values (loja, 'marcaA moto');
  insert into public.funnel_events (restaurant_id, session_id, step) values (loja, gen_random_uuid(), 'visit');
  insert into public.ifood_merchants (restaurant_id, merchant_id) values (loja, 'marcaA-merchant');
  insert into public.ifood_orders (external_id, restaurant_id, order_id) values ('marcaA-ext', loja, pedido);
  insert into public.ifood_events (event_id, restaurant_id, external_id, code, result) values ('marcaA-ev', loja, 'marcaA-ext', 'PLC', 'ok');
  insert into public.cart_optouts (restaurant_id, phone_hash) values (loja, 'marcaA-hash-1');
  insert into public.cart_reminders (restaurant_id, phone_hash) values (loja, 'marcaA-hash-2');
  insert into public.loyalty_cards (id, restaurant_id, token_hash) values (cartao, loja, 'marcaA-token');
  insert into public.loyalty_settings (restaurant_id) values (loja);
  insert into public.scheduling_settings (restaurant_id) values (loja);
  insert into public.restaurant_tables (id, restaurant_id, label) values (mesa, loja, 'marcaA mesa');
  insert into public.table_bills (id, restaurant_id, table_id) values (conta, loja, mesa);
  insert into public.menu_import_keys (restaurant_id, import_key, product_id) values (loja, 'marcaA-chave', prod);
  insert into public.audit_log (restaurant_id, action, entity, summary) values (loja, 'update', 'restaurants', 'marcaA alteração');
  insert into public.plans (id, name, price) values (plano, 'Plano', 10);
  insert into public.billing_subscriptions (id, restaurant_id, plan_id, amount, status, provider, activated_at, provider_subscription_id, provider_customer_id)
  values (assinatura, loja, plano, 10, 'active', 'asaas', now(), 'marcaA-sub', 'marcaA-cli');
  insert into public.billing_payments (subscription_id, provider, provider_payment_id, amount, status, last_event_at) values (assinatura, 'asaas', 'marcaA-pay', 10, 'pending', now());
  insert into public.trial_extensions (restaurant_id, owner_user_id, granted_by, days, new_ends_at) values (loja, dono_a, master, 5, now());
  insert into public.payment_events (provider, event_id, payment_id, status) values ('asaas', 'marcaA-event', gen_random_uuid(), 'ok');
  insert into public.asaas_webhook_events (asaas_event_id, event_type, payload) values ('marcaA-evt', 'PAYMENT_CREATED', '{}');
  set local session_replication_role = origin;

  marcas := 'marcaa|' || concat_ws('|', loja, cat, prod, pedido, entrega, sessao, mesa, conta, membro, convite, dono_a);

  -- ---------- tabelas ----------
  -- Quem pode, sobre as linhas da loja A: ler | alterar | apagar | inserir. Tudo o que não está listado tem de ser recusado.
  -- `filtro` é o que separa as linhas da loja A nas tabelas sem restaurant_id.
  for t in
    select c.relname as nome,
           case when exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'restaurant_id' and not a.attisdropped) then format('restaurant_id = %L', loja)
                when c.relname = 'restaurants' then format('id = %L', loja)
                when c.relname = 'profiles' then format('user_id = %L', dono_a)
                when c.relname = 'whatsapp_notices' then format('order_id = %L', pedido)
                when c.relname = 'billing_payments' then format('subscription_id = %L', assinatura)
                else 'true' end as filtro,
           c.oid as oid
      from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p') order by 1
  loop
    total := total + 1;
    if not (select c.relrowsecurity from pg_class c where c.oid = format('public.%I', t.nome)::regclass) then fails := fails || format('%s sem RLS', t.nome); end if;
    execute format('select to_jsonb(r) from public.%I r where %s limit 1', t.nome, t.filtro) into linha;
    total := total + 1;
    if linha is null and t.nome not in ('rate_limits', 'billing_settings', 'platform_settings') then
      fails := fails || format('%s sem linha da loja A: o teste não prova nada', t.nome);
    end if;
    quem_le := '{}'; quem_altera := '{}'; quem_apaga := '{}'; quem_insere := '{}';
    for i in 1 .. array_length(pessoas, 1) loop
      p := pessoas[i]; u := ids[i];
      select * into r from pg_temp.tenta(u, format('select count(*)::text from public.%I where %s', t.nome, t.filtro), loja);
      if r.situacao = 'ok' and r.saida <> '0' then quem_le := quem_le || p; end if;
      if r.situacao <> 'ok' and r.situacao not like 'ERRO 42501%' then fails := fails || format('%s: leitura de %s: %s', t.nome, p, r.situacao); end if;
      -- a permissão pode ser por coluna: tenta uma que o papel tenha (ou a primeira, para confirmar a recusa)
      select a.attname into coluna from pg_attribute a
       where a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped and a.attidentity = '' and a.attgenerated = ''
       order by has_column_privilege(case when u is null then 'anon' else 'authenticated' end, t.oid, a.attnum, 'update') desc, a.attnum limit 1;
      select * into r from pg_temp.tenta(u, format('with x as (update public.%I set %I = %I where %s returning 1) select count(*)::text from x', t.nome, coluna, coluna, t.filtro), loja);
      if r.situacao like 'ERRO 23%' or (r.situacao = 'ok' and r.saida <> '0') then quem_altera := quem_altera || p;
      elsif r.situacao <> 'ok' and r.situacao not like 'ERRO 42501%' then fails := fails || format('%s: alteração de %s recusada por outro motivo: %s', t.nome, p, r.situacao); end if;
      select * into r from pg_temp.tenta(u, format('with x as (delete from public.%I where %s returning 1) select count(*)::text from x', t.nome, t.filtro), loja);
      if r.situacao like 'ERRO 23%' or (r.situacao = 'ok' and r.saida <> '0') then quem_apaga := quem_apaga || p;
      elsif r.situacao <> 'ok' and r.situacao not like 'ERRO 42501%' then fails := fails || format('%s: exclusão de %s recusada por outro motivo: %s', t.nome, p, r.situacao); end if;
      if linha is not null then
        -- só as colunas que o papel pode preencher (sem nenhuma, manda todas para confirmar a recusa)
        select coalesce(string_agg(quote_ident(a.attname), ', ' order by a.attnum) filter (where has_column_privilege(case when u is null then 'anon' else 'authenticated' end, t.oid, a.attnum, 'insert')),
                        string_agg(quote_ident(a.attname), ', ' order by a.attnum)) into colunas
          from pg_attribute a where a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = '';
        select * into r from pg_temp.tenta(u, format('insert into public.%I (%s) overriding system value select %s from jsonb_populate_record(null::public.%I, %L) returning %L', t.nome, colunas, colunas, t.nome,
          case when linha ? 'id' and jsonb_typeof(linha -> 'id') = 'string' then linha || jsonb_build_object('id', gen_random_uuid()) else linha end, '1'), loja);
        -- passou pela permissão: entrou, ou só esbarrou numa regra de integridade (a linha é cópia de uma que existe)
        if r.situacao = 'ok' or r.situacao like 'ERRO 23%' then quem_insere := quem_insere || p;
        elsif r.situacao not like 'ERRO 42501%' then fails := fails || format('%s: inclusão de %s recusada por outro motivo: %s', t.nome, p, r.situacao); end if;
      end if;
      total := total + 4;
    end loop;
    obtido := jsonb_build_array(array_to_string(quem_le, ' '), array_to_string(quem_altera, ' '), array_to_string(quem_apaga, ' '), array_to_string(quem_insere, ' '));
    total := total + 1;
    if not esperado ? t.nome then
      fails := fails || format('tabela sem classificação: %s %s', t.nome, obtido);
    else
      select jsonb_agg(coalesce(grupos ->> x.v, x.v) order by x.i) into linha from jsonb_array_elements_text(esperado -> t.nome) with ordinality as x(v, i);
      if linha <> obtido then fails := fails || format('%s [ler, alterar, apagar, inserir]: esperado %s, obtido %s', t.nome, linha, obtido); end if;
    end if;
    catalogo := catalogo || jsonb_build_object(t.nome, 1);
  end loop;
  for v in select k from jsonb_object_keys(esperado) k where not catalogo ? k loop fails := fails || format('tabela classificada que não existe: %s', v); end loop;

  -- ---------- loja ainda não publicada: a vitrine dela não aparece para quem é de fora ----------
  update public.restaurants set onboarding_completed = false where id = loja;
  for v in select k from jsonb_object_keys(esperado) k where esperado -> k ->> 0 = 'T' order by 1 loop
    for i in 1 .. array_length(pessoas, 1) loop
      continue when pessoas[i] in ('equipe_a', 'dono_a');
      select * into r from pg_temp.tenta(ids[i], format('select count(*)::text from public.%I where restaurant_id = %L', v, loja), loja);
      total := total + 1;
      if r.situacao <> 'ok' or r.saida <> '0' then fails := fails || format('%s de loja não publicada: %s leu %s (%s)', v, pessoas[i], r.saida, r.situacao); end if;
    end loop;
  end loop;
  update public.restaurants set onboarding_completed = true where id = loja;

  -- ---------- arquivos (Storage): a equipe lista, o dono apaga; o envio é do servidor ----------
  insert into storage.objects (bucket_id, name) values ('restaurant-assets', loja || '/logo/marcaA.png');
  perform set_config('storage.allow_delete_query', 'true', true); -- o Storage local barra DELETE direto; aqui só as políticas importam
  coluna := format('bucket_id = %L and name = %L', 'restaurant-assets', loja || '/logo/marcaA.png');
  for i in 1 .. array_length(pessoas, 1) loop
    p := pessoas[i]; u := ids[i];
    for f in
      select x.* from (values
        ('ler', p in ('equipe_a', 'dono_a'), format('select count(*)::text from storage.objects where %s', coluna)),
        ('alterar', false, format('with x as (update storage.objects set name = name where %s returning 1) select count(*)::text from x', coluna)),
        ('apagar', p = 'dono_a', format('with x as (delete from storage.objects where %s returning 1) select count(*)::text from x', coluna)),
        ('inserir', false, format('insert into storage.objects (bucket_id, name) values (%L, %L) returning %L', 'restaurant-assets', loja || '/logo/outro.png', '1')),
        ('levar para a outra loja', false, format('with x as (update storage.objects set name = %L where %s returning 1) select count(*)::text from x', loja_b || '/logo/tomado.png', coluna))
      ) as x(acao, pode, consulta)
    loop
      select * into r from pg_temp.tenta(u, f.consulta, loja);
      total := total + 1;
      if (r.situacao = 'ok' and r.saida <> '0') <> f.pode then fails := fails || format('storage.objects: %s por %s: %s %s', f.acao, p, r.situacao, r.saida); end if;
      if r.situacao <> 'ok' and r.situacao not like 'ERRO 42501%' then fails := fails || format('storage.objects: %s por %s recusado por outro motivo: %s', f.acao, p, r.situacao); end if;
    end loop;
  end loop;

  -- ---------- catálogo ----------
  -- controle 8: onde a escrita é concedida coluna a coluna, a lista é exata (papel, plano, bloqueio e dono ficam de fora)
  select coalesce(string_agg(x.linha, '; ' order by x.linha), '') into v from (
    select format('%s %s %s: %s', c.relname, pr.papel, pr.priv, string_agg(a.attname, ',' order by a.attname)) as linha
      from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped,
           (values ('anon'), ('authenticated')) pa(papel), lateral (values (pa.papel, 'INSERT'), (pa.papel, 'UPDATE')) pr(papel, priv)
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
       and has_column_privilege(pr.papel, c.oid, a.attnum, pr.priv) and not has_table_privilege(pr.papel, c.oid, pr.priv)
     group by c.relname, pr.papel, pr.priv) x;
  if v <> colunas_concedidas then fails := fails || format('colunas concedidas mudaram: %s', v); end if;
  total := total + 4;
  select string_agg(oid::regprocedure::text, ', ') into v from pg_proc
   where pronamespace = 'public'::regnamespace and prosecdef and not exists (select 1 from unnest(proconfig) c where c like 'search_path=%');
  if v is not null then fails := fails || format('SECURITY DEFINER sem search_path fixado: %s', v); end if;
  select string_agg(tablename || ':' || policyname, ', ') into v from pg_policies
   where schemaname = 'public' and cmd <> 'SELECT' and roles && array['anon', 'public']::name[];
  if v is not null then fails := fails || format('política de escrita para visitante: %s', v); end if;
  select string_agg(c.relname, ', ') into v from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('v', 'm') and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('authenticated', c.oid, 'select'));
  if v is not null then fails := fails || format('visão exposta (ignora RLS): %s', v); end if;

  -- ---------- funções ----------
  -- (quem consegue | chamada com os identificadores da loja A | erro de regra que quem consegue pode receber)
  for f in
    select x.* from (values
      ('_document_check_digit', 'T', $q$public._document_check_digit('123', array[2,3,4])$q$, null),
      ('accept_restaurant_invite', '', $q$public.accept_restaurant_invite('{token}')$q$, null),
      ('add_combo_item', 'D', $q$public.add_combo_item('{combo}', '{prod2}', 1)$q$, null),
      ('add_product_addon_group', 'D', $q$public.add_product_addon_group('{prod2}', '{grp}')$q$, null),
      ('advance_order_status', 'M', $q$public.advance_order_status('{pedido}', 'received')$q$, null),
      ('assign_courier', 'M', $q$public.assign_courier('{entrega}', 'Entregador')$q$, null),
      ('billing_begin_subscription', 'donos', $q$public.billing_begin_subscription('{plano}', 'asaas')$q$, 'already_subscribed'),
      ('billing_pending_subscription', 'donos', $q$public.billing_pending_subscription()$q$, null),
      ('billing_subscription_provider', 'L', $q$public.billing_subscription_provider()$q$, null),
      ('billing_webhook_token_valid', '', $q$public.billing_webhook_token_valid('token-errado')$q$, null),
      ('cancel_order', 'M', $q$public.cancel_order('{pedido}', 'motivo')$q$, null),
      ('cash_cancellations_list', 'D', $q$public.cash_cancellations_list('{sessao}')$q$, null),
      ('cash_close', 'equipes', $q$public.cash_close(100, '')$q$, 'no_open_cash|cash_not_open|pending'),
      ('cash_current', 'equipes', $q$public.cash_current()$q$, null),
      ('cash_history', 'donos', $q$public.cash_history(10)$q$, null),
      ('cash_movements_list', 'M', $q$public.cash_movements_list('{sessao}')$q$, null),
      ('cash_open', 'equipes', $q$public.cash_open(10)$q$, 'already_open'),
      ('cash_record_movement', 'equipes', $q$public.cash_record_movement('supply', 1, 'troco')$q$, 'no_open_cash|cash_not_open'),
      ('cash_session_sales', 'M', $q$public.cash_session_sales('{sessao}')$q$, null),
      ('cash_session_totals', 'D', $q$public.cash_session_totals('{sessao}')$q$, null),
      ('create_addon', 'D', $q$public.create_addon('{loja}', '{grp}', 'x', '', 1, true)$q$, null),
      ('create_addon_group', 'D', $q$public.create_addon_group('{loja}', 'x', '', 0, 1, false)$q$, null),
      ('create_category', 'D', $q$public.create_category('{loja}', 'x', '')$q$, null),
      ('create_combo', 'D', $q$public.create_combo('{loja}', 'x', '', 1, true)$q$, null),
      ('create_counter_checkout_order', 'M', $q$public.create_counter_checkout_order(19, jsonb_build_object('p_slug', '{slug}', 'p_customer_name', '', 'p_customer_phone', '', 'p_payment_method', 'pix', 'p_items', '[{"product_id":"{prod}","quantity":1}]'::jsonb, 'p_idempotency_key', 'ca-balcao-1'))$q$, null),
      ('create_counter_order', 'M', $q$public.create_counter_order('{slug}', '', '', 'pix', '[{"product_id":"{prod}","quantity":1}]'::jsonb, 'ca-balcao-2')$q$, null),
      ('create_product', 'D', $q$public.create_product('{loja}', '{cat}', 'x', '', 1, 0, true)$q$, null),
      ('create_restaurant', 'L', $q$public.create_restaurant('Nova', 'ca-loja-nova')$q$, null),
      ('create_restaurant_invite', 'donos', $q$public.create_restaurant_invite('novo@outra.test')$q$, null),
      ('get_cart_reminder_stats', 'D', $q$public.get_cart_reminder_stats('{loja}')$q$, null),
      ('get_my_access_state', 'L', $q$public.get_my_access_state()$q$, null),
      ('my_restaurant_uses_ifood', 'L', $q$public.my_restaurant_uses_ifood()$q$, null),
      ('get_my_staff_restaurant', 'equipes', $q$public.get_my_staff_restaurant()$q$, null),
      ('get_order_funnel', 'D', $q$public.get_order_funnel('{loja}', 7)$q$, null),
      ('get_public_order', 'T', $q$public.get_public_order('{slug}', gen_random_uuid())$q$, null),
      ('get_public_restaurant_by_slug', 'T', $q$public.get_public_restaurant_by_slug('{slug}')$q$, null),
      ('get_restaurant_invite_by_token', 'T', $q$public.get_restaurant_invite_by_token(gen_random_uuid())$q$, null),
      ('get_restaurant_members', 'equipes', $q$public.get_restaurant_members()$q$, null),
      ('import_menu', 'D', $q$public.import_menu('{loja}', '[{"key":"k1","category":"c","name":"n","price":1}]'::jsonb, true)$q$, null),
      ('is_platform_admin', 'X', $q$public.is_platform_admin()$q$, null),
      ('is_restaurant_member', 'M', $q$public.is_restaurant_member('{loja}')$q$, null),
      ('is_restaurant_owner', 'D', $q$public.is_restaurant_owner('{loja}')$q$, null),
      ('is_restaurant_publicly_visible', 'T', $q$public.is_restaurant_publicly_visible('{loja}')$q$, null),
      ('is_slug_available', 'L', $q$public.is_slug_available('ca-livre')$q$, null),
      ('is_valid_document', 'T', $q$public.is_valid_document('1')$q$, null),
      ('mark_station_ready', 'M', $q$public.mark_station_ready('{cozinha}', 'kitchen')$q$, null),
      ('master_audit_list', 'X', $q$public.master_audit_list(10, 0, '{loja}')$q$, null),
      ('master_dashboard_stats', 'X', $q$public.master_dashboard_stats()$q$, null),
      ('master_extend_trial', 'X', $q$public.master_extend_trial('{loja}', 5)$q$, 'has_plan'),
      ('master_get_restaurant', 'X', $q$public.master_get_restaurant('{loja}')$q$, null),
      ('master_get_restaurant_trial', 'X', $q$public.master_get_restaurant_trial('{loja}')$q$, null),
      ('master_list_restaurants', 'X', $q$public.master_list_restaurants(null, null, 10, 0)$q$, null),
      ('master_metrics', 'X', $q$public.master_metrics(30)$q$, null),
      ('master_restaurant_features', 'X', $q$public.master_restaurant_features('{loja}')$q$, null),
      ('master_set_billing_block', 'X', $q$public.master_set_billing_block('{loja}', true, 'teste')$q$, null),
      ('master_set_restaurant_feature', 'X', $q$public.master_set_restaurant_feature('{loja}', 'cart_reminders', false)$q$, null),
      ('master_set_subscription_provider', 'X', $q$public.master_set_subscription_provider('asaas')$q$, null),
      ('move_addon', 'D', $q$public.move_addon('{addon}', 'up')$q$, null),
      ('move_addon_group', 'D', $q$public.move_addon_group('{grp}', 'up')$q$, null),
      ('move_category', 'D', $q$public.move_category('{cat}', 'up')$q$, null),
      ('move_combo', 'D', $q$public.move_combo('{combo}', 'up')$q$, null),
      ('move_combo_item', 'D', $q$public.move_combo_item('{item_combo}', 'up')$q$, null),
      ('move_product', 'D', $q$public.move_product('{prod}', 'down')$q$, null),
      ('move_product_addon_group', 'D', $q$public.move_product_addon_group('{pag}', 'up')$q$, null),
      ('move_product_image', 'D', $q$public.move_product_image('{img}', 'up')$q$, null),
      ('process_asaas_webhook', '', $q$public.process_asaas_webhook('token-errado', 'e1', 'PAYMENT_CONFIRMED', now(), 's', 'c', 'p', 1, current_date, now(), 'x')$q$, null),
      ('remove_restaurant_member', 'D', $q$public.remove_restaurant_member('{membro}')$q$, null),
      ('resend_restaurant_invite', 'D', $q$public.resend_restaurant_invite('{convite}')$q$, null),
      ('restaurant_audit_recent', 'donos', $q$public.restaurant_audit_recent(10)$q$, null),
      ('revoke_restaurant_invite', 'D', $q$public.revoke_restaurant_invite('{convite}')$q$, null),
      ('set_delivery_delay', 'M', $q$public.set_delivery_delay('{loja}', 10, 30)$q$, null),
      ('set_loyalty_settings', 'donos', $q$public.set_loyalty_settings(true, 5, 10, 0)$q$, null),
      ('set_scheduling_settings', 'donos', $q$public.set_scheduling_settings(true, 30, 5, 30, 3, 20, '{}'::date[])$q$, null),
      ('storage_path_restaurant_id', 'L', $q$public.storage_path_restaurant_id('x/y')$q$, null),
      ('table_bill_close', 'M', $q$public.table_bill_close('{conta}', 'pix')$q$, null),
      ('table_create', 'donos', $q$public.table_create('Mesa 9')$q$, null),
      ('table_new_code', 'D', $q$public.table_new_code('{mesa}')$q$, null),
      ('table_set_active', 'D', $q$public.table_set_active('{mesa}', false)$q$, null),
      ('table_set_kiosk', 'D', $q$public.table_set_kiosk('{mesa}', true)$q$, null),
      ('update_addon', 'D', $q$public.update_addon('{addon}', 'x', '', 1, true)$q$, null),
      ('update_addon_group', 'D', $q$public.update_addon_group('{grp}', 'x', '', 0, 1, false)$q$, null),
      ('update_billing_settings', 'X', $q$public.update_billing_settings('um-token-de-teste-bem-grande-000000')$q$, null),
      ('update_combo', 'D', $q$public.update_combo('{combo}', 'x', '', 1, true)$q$, null),
      ('update_combo_item', 'D', $q$public.update_combo_item('{item_combo}', 2)$q$, null),
      ('update_platform_settings', 'X', $q$public.update_platform_settings('a@outra.test', '11999990000')$q$, null),
      ('update_product', 'D', $q$public.update_product('{prod}', '{cat}', 'x', '', 1, 0, true)$q$, null)
    ) as x(nome, quem, chamada, erro_ok)
  loop
    catalogo := catalogo || jsonb_build_object('fn ' || f.nome, 1);
    chamada := f.chamada;
    foreach v in array array['token', 'loja', 'slug', 'cat', 'prod2', 'prod', 'grp', 'addon', 'pag', 'img', 'combo', 'item_combo', 'sessao', 'pedido', 'entrega', 'cozinha', 'mesa', 'conta', 'membro', 'convite', 'plano'] loop
      chamada := replace(chamada, '{' || v || '}', case v when 'token' then token::text when 'loja' then loja::text when 'slug' then slug when 'cat' then cat::text
        when 'prod2' then prod2::text when 'prod' then prod::text when 'grp' then grp::text when 'addon' then addon::text when 'pag' then pag::text when 'img' then img::text
        when 'combo' then combo::text when 'item_combo' then item_combo::text when 'sessao' then sessao::text when 'pedido' then pedido::text when 'entrega' then entrega::text
        when 'cozinha' then cozinha::text when 'mesa' then mesa::text when 'conta' then conta::text when 'membro' then membro::text when 'convite' then convite::text else plano::text end);
    end loop;
    permitidos := string_to_array(coalesce(grupos ->> f.quem, f.quem), ' ');
    for i in 1 .. array_length(pessoas, 1) loop
      p := pessoas[i]; u := ids[i];
      select * into r from pg_temp.tenta(u, format('select coalesce(string_agg(x::text, %L), %L) from %s x', ' ', '', chamada), loja);
      total := total + 1;
      if p = any (permitidos) then
        -- quem pode precisa chegar ao fim: é o que prova que a recusa dos outros é por permissão
        if r.situacao <> 'ok' and (f.erro_ok is null or r.situacao !~ f.erro_ok) then fails := fails || format('%s: %s devia conseguir: %s', f.nome, p, r.situacao); end if;
      else
        if r.situacao = 'ok' and coalesce(r.saida, '') not in ('', 'f', 'false', '0') then fails := fails || format('%s: %s recebeu %s', f.nome, p, left(r.saida, 80)); end if;
        if r.situacao <> 'ok' and r.situacao !~ '^ERRO (42501|28000)|not_authorized|not_authenticated|owner_required|permission denied|_not_found|not_found|email_mismatch|unauthorized|invalid_token|no_restaurant|restaurant_required|no_open_cash|cash_not_open'
        then fails := fails || format('%s: %s recusado por outro motivo: %s', f.nome, p, r.situacao); end if;
      end if;
      -- só membro da loja A (ou o master, nas funções dele) pode mudar algo dela ou ver o que é dela
      if p not in ('equipe_a', 'dono_a') and not (f.quem = 'X' and p = 'master') then
        if r.mudou then fails := fails || format('%s: %s alterou dados da loja A', f.nome, p); end if;
        if f.quem <> 'T' and lower(coalesce(r.saida, '')) ~ marcas then fails := fails || format('%s: %s viu dado da loja A: %s', f.nome, p, left(r.saida, 120)); end if;
      end if;
    end loop;
  end loop;
  for v in
    select distinct p2.proname from pg_proc p2
     where p2.pronamespace = 'public'::regnamespace and p2.prorettype <> 'trigger'::regtype
       and (has_function_privilege('anon', p2.oid, 'execute') or has_function_privilege('authenticated', p2.oid, 'execute'))
       and not catalogo ? ('fn ' || p2.proname)
  loop fails := fails || format('função exposta sem classificação: %s', v); end loop;
  total := total + 1;

  if cardinality(fails) = 0 then
    raise exception 'RESULTADO: OK | % verificacoes', total;
  end if;
  raise exception E'RESULTADO: FALHOU (%) | % verificacoes\n%', cardinality(fails), total, array_to_string(fails, E'\n');
end $$;
