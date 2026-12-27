-- Estado sintético sobre o esquema da main: 4 lojas, 120 dias de pedidos em todos os status, caixas, cupons,
-- assinaturas e uma conta sem documento. Nada aqui é dado real.
\set ON_ERROR_STOP 1
begin;
select set_config('ensaio.senha', :'senha', false) is not null;
select setseed(0.31);

create temp table s (i int, store uuid, owner uuid) on commit drop;
do $$
declare
  i int; u uuid; r uuid; g uuid; c uuid; p uuid; plan uuid; sub uuid;
  docs text[] := array['98765432100','13579246828','16899535009','86419753228'];
begin
  select id into plan from public.plans order by price limit 1;
  if plan is null then
    insert into public.plans (name, price) values ('Plano Teste', 79.90) returning id into plan;
  end if;
  for i in 1..4 loop
    u := gen_random_uuid();
    insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change)
    values (u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', format('dono%s@ensaio.invalid', i),
      extensions.crypt(current_setting('ensaio.senha'), extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}',
      jsonb_build_object('name', 'Dono ' || i, 'phone', '1199999000' || i, 'document', docs[i]), now() - interval '200 days', now(), '', '', '', '');
    insert into auth.identities (id, user_id, identity_data, provider, provider_id, created_at, updated_at, last_sign_in_at)
    values (gen_random_uuid(), u, jsonb_build_object('sub', u::text, 'email', format('dono%s@ensaio.invalid', i)), 'email', u::text, now(), now(), now());
    update public.profiles set trial_ends_at = now() + interval '30 days' where user_id = u;
    insert into public.restaurants (name, slug, status, onboarding_completed, service_delivery, service_pickup, delivery_fee, minimum_order_value, payment_pix, payment_cash, payment_card)
      values ('Loja Ensaio ' || i, 'ensaio-loja-' || i, 'active', true, true, true, 5, 0, true, true, true) returning id into r;
    insert into s values (i, r, u);
    insert into public.restaurant_members (restaurant_id, user_id, role) values (r, u, 'OWNER');
    insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order) select r, d, '00:00', '00:00', 1 from generate_series(0, 6) d;
    insert into public.addon_groups (restaurant_id, name, display_order) values (r, 'Extras', 1) returning id into g;
    insert into public.addons (restaurant_id, addon_group_id, name, price, display_order) values (r, g, 'Bacon', 4, 1), (r, g, 'Queijo', 3, 2);
    insert into public.categories (restaurant_id, name, display_order) values (r, 'Lanches', 1) returning id into c;
    for p in insert into public.products (restaurant_id, category_id, name, price, display_order)
      select r, c, 'Produto ' || n, 10 + n * 2.5, n from generate_series(1, 25) n returning id
    loop
      insert into public.product_addon_groups (restaurant_id, product_id, addon_group_id, display_order) values (r, p, g, 1);
    end loop;
    insert into public.delivery_zones (restaurant_id, neighborhood, delivery_fee) values (r, 'Bairro Caro', 12), (r, 'Centro', 6);
    insert into public.coupons (restaurant_id, code, discount_type, discount_value, max_uses, uses_count, is_active)
      values (r, 'DEZ', 'percent', 10, null, 40, true), (r, 'ACABOU', 'fixed', 5, 3, 3, true), (r, 'VELHO', 'percent', 20, null, 7, false);
    insert into public.promotions (restaurant_id, name, discount_type, discount_value, is_active) values (r, 'Semana antiga', 'percent', 15, false);
    insert into public.billing_subscriptions (restaurant_id, plan_id, provider, provider_customer_id, provider_subscription_id, amount, status, activated_at, cancelled_at, current_period_end)
      values (r, plan, 'asaas', 'cus_ensaio_' || i, 'sub_ensaio_' || i, 79.90,
              (array['active','overdue','cancelled','pending'])[i], case when i < 4 then now() - interval '90 days' end,
              case when i = 3 then now() - interval '10 days' end, now() + interval '20 days') returning id into sub;
    insert into public.billing_payments (subscription_id, provider, provider_payment_id, amount, status, due_date, paid_at, last_event_at)
      select sub, 'asaas', format('pay_ensaio_%s_%s', i, m), 79.90, case when m = 0 and i = 2 then 'overdue' else 'confirmed' end,
             (now() - make_interval(months => m))::date, case when not (m = 0 and i = 2) then now() - make_interval(months => m) end, now() - make_interval(months => m)
        from generate_series(0, 3) m;
    -- caixas fechados (um por dia, 60 dias) e um aberto
    insert into public.cash_sessions (restaurant_id, opened_by, opened_at, opening_amount, closed_by, closed_at, counted_cash, expected_cash, notes)
      select r, u, date_trunc('day', now()) - make_interval(days => d) + interval '10 hours', 100, u,
             date_trunc('day', now()) - make_interval(days => d) + interval '23 hours', 300 + d, 300 + d, 'fechamento sintético'
        from generate_series(1, 60) d;
    insert into public.cash_sessions (restaurant_id, opened_by, opened_at, opening_amount) values (r, u, now() - interval '3 hours', 150);
  end loop;

  -- conta sem documento (equipe convidada antes)
  u := gen_random_uuid();
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change)
  values (u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'semdoc@ensaio.invalid',
    extensions.crypt(current_setting('ensaio.senha'), extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}', '{"name":"Sem Documento","phone":"11999990099","document":"64209876526"}', now(), now(), '', '', '', '');
  update public.profiles set document = null where user_id = u;
  insert into public.restaurant_members (restaurant_id, user_id, role) select t.store, u, 'STAFF' from s t where t.i = 1;
end $$;

-- 30.000 pedidos em 120 dias, todos os status de cada canal
insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, delivery_street, delivery_number, delivery_neighborhood, delivery_city,
  payment_method, subtotal, delivery_fee, discount_amount, total, status, idempotency_key, created_at, updated_at, coupon_code)
select s.store, n, 'Cliente ' || (n % 900), '119' || lpad((n % 90000000)::text, 8, '0'), x.kind,
  case when x.kind = 'delivery' then 'Rua Sintética' end, case when x.kind = 'delivery' then (n % 500)::text end,
  case when x.kind = 'delivery' then 'Centro' end, case when x.kind = 'delivery' then 'Cidade Teste' end,
  (array['pix','cash','card'])[1 + n % 3], x.sub, case when x.kind = 'delivery' then 5 else 0 end, x.disc,
  x.sub - x.disc + case when x.kind = 'delivery' then 5 else 0 end,
  case x.kind
    when 'delivery' then (array['received','confirmed','preparing','ready','out_for_delivery','delivered','delivered','delivered','cancelled'])[1 + n % 9]
    else (array['received','confirmed','preparing','ready','picked_up','picked_up','picked_up','cancelled'])[1 + n % 8] end,
  format('ensaio-%s-%s', s.i, n), now() - (n % 120) * interval '1 day' - (n % 700) * interval '1 minute', now() - (n % 120) * interval '1 day',
  case when x.disc > 0 then 'DEZ' end
from s cross join generate_series(1, 7500) n
cross join lateral (select (array['delivery','pickup','counter'])[1 + (n / 7) % 3] as kind, (20 + n % 60)::numeric(10,2) as sub,
  case when n % 11 = 0 then round((20 + n % 60) * 0.10, 2) else 0 end as disc) x;

insert into public.order_counters (restaurant_id, last_order_number) select store, 7500 from s
  on conflict (restaurant_id) do update set last_order_number = 7500;

insert into public.order_items (restaurant_id, order_id, product_id, product_name, unit_price, quantity, subtotal, created_at)
select o.restaurant_id, o.id, null, 'Produto antigo ' || k, round(o.subtotal / 2, 2), 1, round(o.subtotal / 2, 2), o.created_at
from public.orders o cross join generate_series(1, 2) k;

insert into public.order_item_addons (restaurant_id, order_item_id, addon_name, unit_price, subtotal)
select i.restaurant_id, i.id, 'Bacon', 4, 4 from public.order_items i where abs(hashtext(i.id::text)) % 5 = 0;

insert into public.order_status_history (restaurant_id, order_id, from_status, to_status, created_at)
select o.restaurant_id, o.id, 'received', o.status, o.updated_at from public.orders o where o.status <> 'received';

insert into public.trial_extensions (restaurant_id, owner_user_id, granted_by, days, new_ends_at) select store, owner, owner, 7, now() + interval '37 days' from s where i = 4;
commit;
analyze;
