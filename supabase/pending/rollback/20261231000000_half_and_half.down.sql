-- Rollback de supabase/pending/20261231000000_half_and_half.sql
-- Gerado por scripts/homologacao/rollback.mjs e conferido no banco local. Aplicar na ordem INVERSA das pendentes,
-- numa transação, depois de voltar o aplicativo à versão anterior. Exige backup confirmado.
-- APAGA DADOS: coluna public.order_items.flavor_ids, tabela public.category_half_rules.
-- Aplicar uma única vez.

set local check_function_bodies = off;
set local search_path = '';

drop policy category_half_rules_delete_owner on public.category_half_rules;
drop policy category_half_rules_insert_owner on public.category_half_rules;
drop policy category_half_rules_select_members on public.category_half_rules;
drop policy category_half_rules_select_public on public.category_half_rules;
drop policy category_half_rules_update_owner on public.category_half_rules;
alter table public.category_half_rules drop constraint category_half_rules_category_id_fkey;
alter table public.category_half_rules drop constraint category_half_rules_restaurant_id_fkey;
alter table public.order_items drop column flavor_ids;
drop table public.category_half_rules;
drop function public._half_and_half(uuid,uuid,jsonb);
CREATE OR REPLACE FUNCTION public._checkout_order_differs(p_order_id uuid, p_order jsonb, p_expected_total numeric)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    o.fulfillment_type is distinct from p_order ->> 'p_fulfillment_type'
    or o.payment_method is distinct from p_order ->> 'p_payment_method'
    or o.total is distinct from p_expected_total
    -- mesa sem nome: o create_table_order grava "Mesa N"
    or o.customer_name is distinct from coalesce(nullif(trim(p_order ->> 'p_customer_name'), ''), 'Mesa ' || o.table_label)
    or o.scheduled_for is distinct from (p_order ->> 'p_scheduled_for')::timestamptz
    or o.table_id is distinct from (
         select t.id from public.restaurant_tables t
          where t.restaurant_id = o.restaurant_id and t.code = (p_order ->> 'p_table_code')::uuid)
    or o.customer_phone is distinct from trim(p_order ->> 'p_customer_phone')
    or o.observation is distinct from nullif(trim(coalesce(p_order ->> 'p_observation', '')), '')
    or o.change_for is distinct from
         case when o.payment_method = 'cash' then (p_order ->> 'p_change_for')::numeric(10, 2) end
    or (o.fulfillment_type = 'delivery' and row(
          o.delivery_zip, o.delivery_street, o.delivery_number, o.delivery_complement,
          o.delivery_neighborhood, o.delivery_city, o.delivery_state, o.delivery_reference
        ) is distinct from row(
          nullif(trim(coalesce(p_order ->> 'p_delivery_zip', '')), ''),
          nullif(trim(coalesce(p_order ->> 'p_delivery_street', '')), ''),
          nullif(trim(coalesce(p_order ->> 'p_delivery_number', '')), ''),
          nullif(trim(coalesce(p_order ->> 'p_delivery_complement', '')), ''),
          nullif(trim(coalesce(p_order ->> 'p_delivery_neighborhood', '')), ''),
          nullif(trim(coalesce(p_order ->> 'p_delivery_city', '')), ''),
          nullif(trim(coalesce(p_order ->> 'p_delivery_state', '')), ''),
          nullif(trim(coalesce(p_order ->> 'p_delivery_reference', '')), '')
        ))
    or array(
         select jsonb_build_array(i.product_id, i.quantity, i.observation, array(
                  select a.addon_id from public.order_item_addons a where a.order_item_id = i.id order by a.addon_id))::text
           from public.order_items i
          where i.order_id = o.id
          order by 1
       ) is distinct from array(
         select jsonb_build_array((r.item ->> 'product_id')::uuid, (r.item ->> 'quantity')::integer,
                  nullif(trim(coalesce(r.item ->> 'observation', '')), ''), array(
                    select x.id::uuid
                      from jsonb_array_elements_text(coalesce(r.item -> 'addon_ids', '[]'::jsonb)) x(id)
                     order by 1))::text
           from jsonb_array_elements(p_order -> 'p_items') r(item)
          order by 1
       )
  from public.orders o
  where o.id = p_order_id;
$function$;
CREATE OR REPLACE FUNCTION public.create_order(p_slug text, p_customer_name text, p_customer_phone text, p_fulfillment_type text, p_payment_method text, p_items jsonb, p_idempotency_key text, p_delivery_zip text DEFAULT NULL::text, p_delivery_street text DEFAULT NULL::text, p_delivery_number text DEFAULT NULL::text, p_delivery_complement text DEFAULT NULL::text, p_delivery_neighborhood text DEFAULT NULL::text, p_delivery_city text DEFAULT NULL::text, p_delivery_state text DEFAULT NULL::text, p_delivery_reference text DEFAULT NULL::text, p_change_for numeric DEFAULT NULL::numeric, p_observation text DEFAULT NULL::text, p_delivery_distance_km numeric DEFAULT NULL::numeric, p_coupon_code text DEFAULT NULL::text)
 RETURNS TABLE(public_id uuid, order_number integer, status text, fulfillment_type text, payment_method text, subtotal numeric, delivery_fee numeric, total numeric, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_restaurant record;
  v_existing_order_id uuid;
  v_customer_name text := trim(p_customer_name);
  v_customer_phone text := trim(p_customer_phone);
  v_idempotency_key text := trim(coalesce(p_idempotency_key, ''));
  v_observation text := nullif(trim(coalesce(p_observation, '')), '');
  v_delivery_street text;
  v_delivery_number text;
  v_delivery_complement text;
  v_delivery_neighborhood text;
  v_delivery_city text;
  v_delivery_state text;
  v_delivery_zip text;
  v_delivery_reference text;
  v_delivery_distance_km numeric(6, 2);
  v_change_for numeric;
  v_delivery_fee numeric(10, 2) := 0;
  v_effective_minimum_order numeric(10, 2);
  v_zone record;
  v_subtotal numeric(10, 2) := 0;
  v_coupon record;
  v_discount_amount numeric(10, 2) := 0;
  v_coupon_id uuid;
  v_coupon_code_used text;
  v_promo record;
  v_promotion_id uuid;
  v_promotion_name text;
  v_total numeric(10, 2);
  v_now timestamptz := now();
  v_now_local time;
  v_is_open boolean := false;
  v_order_id uuid;
  v_order_public_id uuid;
  v_order_number integer;
  v_item jsonb;
  v_item_count integer := 0;
  v_product record;
  v_addon_ids jsonb;
  v_addon_id_text text;
  v_addon record;
  v_quantity integer;
  v_item_observation text;
  v_item_subtotal numeric(10, 2);
  v_group_counts jsonb;
  v_group record;
  v_selected_count integer;
  v_item_id uuid;
begin
  select r.id, r.status, r.onboarding_completed, r.service_delivery, r.service_pickup, r.delivery_fee,
         r.minimum_order_value, r.delivery_fee_method, r.delivery_radius_km, r.free_delivery_threshold,
         r.subscription_status
  into v_restaurant
  from public.restaurants r
  where r.slug = lower(trim(p_slug));

  if v_restaurant.id is null or v_restaurant.onboarding_completed is not true then
    raise exception 'restaurant_not_found' using errcode = '22023';
  end if;

  if v_idempotency_key = '' then
    raise exception 'invalid_idempotency_key' using errcode = '22023';
  end if;

  select o.id into v_existing_order_id
  from public.orders o
  where o.restaurant_id = v_restaurant.id and o.idempotency_key = v_idempotency_key;

  if v_existing_order_id is not null then
    return query
      select o.public_id, o.order_number, o.status, o.fulfillment_type, o.payment_method,
             o.subtotal, o.delivery_fee, o.total, o.created_at
      from public.orders o where o.id = v_existing_order_id;
    return;
  end if;

  if v_restaurant.status <> 'active' then
    raise exception 'restaurant_unavailable' using errcode = '22023';
  end if;

  if public._restaurant_access_state(v_restaurant.id) is not null then
    raise exception 'restaurant_unavailable' using errcode = '22023';
  end if;

  -- Horário: mesma regra da vitrine (src/lib/storeHours.ts), inclusive a cauda do período do dia anterior.
  v_is_open := public._restaurant_open_at(v_restaurant.id, v_now, 'America/Sao_Paulo');

  if not v_is_open and p_fulfillment_type <> 'counter'
     and not (p_fulfillment_type = 'pickup' and coalesce(current_setting('menunext.scheduled_for', true), '') <> '') then
    raise exception 'restaurant_closed' using errcode = '22023';
  end if;

  if p_fulfillment_type = 'counter' and v_customer_name = '' then
    v_customer_name := 'Cliente Balcão';
  end if;
  if v_customer_name = '' or length(v_customer_name) > 120 then
    raise exception 'invalid_name' using errcode = '22023';
  end if;
  if p_fulfillment_type not in ('counter', 'dine_in')
     and length(regexp_replace(v_customer_phone, '\D', '', 'g')) not between 10 and 11 then
    raise exception 'invalid_phone' using errcode = '22023';
  end if;

  if p_fulfillment_type not in ('delivery', 'pickup', 'counter', 'dine_in') then
    raise exception 'invalid_fulfillment_type' using errcode = '22023';
  end if;

  if p_fulfillment_type = 'delivery' then
    if v_restaurant.service_delivery is not true then
      raise exception 'delivery_not_available' using errcode = '22023';
    end if;
    v_delivery_street := nullif(trim(coalesce(p_delivery_street, '')), '');
    v_delivery_number := nullif(trim(coalesce(p_delivery_number, '')), '');
    v_delivery_neighborhood := nullif(trim(coalesce(p_delivery_neighborhood, '')), '');
    v_delivery_city := nullif(trim(coalesce(p_delivery_city, '')), '');
    v_delivery_zip := nullif(trim(coalesce(p_delivery_zip, '')), '');
    v_delivery_state := nullif(trim(coalesce(p_delivery_state, '')), '');
    if v_delivery_street is null or v_delivery_number is null or v_delivery_neighborhood is null
       or v_delivery_city is null or v_delivery_zip is null or v_delivery_state is null then
      raise exception 'invalid_address' using errcode = '22023';
    end if;
    v_delivery_complement := nullif(trim(coalesce(p_delivery_complement, '')), '');
    v_delivery_reference := nullif(trim(coalesce(p_delivery_reference, '')), '');
  elsif p_fulfillment_type = 'dine_in' then
    v_delivery_fee := 0;
  elsif p_fulfillment_type = 'counter' then
    if auth.uid() is null then
      raise exception 'not_authenticated' using errcode = '28000';
    end if;
    if not exists (
      select 1 from public.restaurant_members rm
      where rm.restaurant_id = v_restaurant.id and rm.user_id = auth.uid()
    ) then
      raise exception 'not_authorized' using errcode = '42501';
    end if;
    v_delivery_street := null;
    v_delivery_number := null;
    v_delivery_complement := null;
    v_delivery_neighborhood := null;
    v_delivery_city := null;
    v_delivery_state := null;
    v_delivery_zip := null;
    v_delivery_reference := null;
    v_delivery_fee := 0;
  else
    if v_restaurant.service_pickup is not true then
      raise exception 'pickup_not_available' using errcode = '22023';
    end if;
    v_delivery_street := null;
    v_delivery_number := null;
    v_delivery_complement := null;
    v_delivery_neighborhood := null;
    v_delivery_city := null;
    v_delivery_state := null;
    v_delivery_zip := null;
    v_delivery_reference := null;
    v_delivery_fee := 0;
  end if;

  if p_payment_method not in ('pix', 'cash', 'card') and not (p_fulfillment_type = 'dine_in' and p_payment_method = 'tab') then
    raise exception 'invalid_payment_method' using errcode = '22023';
  end if;
  if p_payment_method = 'cash' then
    v_change_for := p_change_for;
  else
    v_change_for := null;
  end if;

  if v_observation is not null and length(v_observation) > 300 then
    raise exception 'observation_too_long' using errcode = '22023';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'empty_cart' using errcode = '22023';
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_item_count := v_item_count + 1;

    begin
      v_quantity := (v_item ->> 'quantity')::integer;
    exception when others then
      raise exception 'invalid_items' using errcode = '22023';
    end;
    if v_quantity is null or v_quantity < 1 or v_quantity > 99 then
      raise exception 'invalid_quantity' using errcode = '22023';
    end if;

    v_item_observation := nullif(trim(coalesce(v_item ->> 'observation', '')), '');
    if v_item_observation is not null and length(v_item_observation) > 200 then
      raise exception 'observation_too_long' using errcode = '22023';
    end if;

    begin
      select p.id, p.name, p.price, p.is_available
      into v_product
      from public.products p
      where p.id = (v_item ->> 'product_id')::uuid and p.restaurant_id = v_restaurant.id;
    exception when others then
      raise exception 'invalid_items' using errcode = '22023';
    end;

    if v_product.id is null then
      raise exception 'product_not_found' using errcode = '22023';
    end if;
    if v_product.is_available is not true then
      raise exception 'product_unavailable' using errcode = '22023';
    end if;

    v_item_subtotal := v_product.price * v_quantity;

    v_group_counts := '{}'::jsonb;

    v_addon_ids := coalesce(v_item -> 'addon_ids', '[]'::jsonb);
    if jsonb_typeof(v_addon_ids) <> 'array' then
      raise exception 'invalid_items' using errcode = '22023';
    end if;

    for v_addon_id_text in select jsonb_array_elements_text(v_addon_ids)
    loop
      begin
        select a.id, a.name, a.price, a.is_available, a.addon_group_id, g.is_active as group_is_active
        into v_addon
        from public.addons a
        join public.addon_groups g on g.id = a.addon_group_id
        where a.id = v_addon_id_text::uuid and a.restaurant_id = v_restaurant.id;
      exception when others then
        raise exception 'invalid_items' using errcode = '22023';
      end;

      if v_addon.id is null then
        raise exception 'addon_not_found' using errcode = '22023';
      end if;
      if v_addon.is_available is not true then
        raise exception 'addon_unavailable' using errcode = '22023';
      end if;
      if v_addon.group_is_active is not true then
        raise exception 'addon_group_inactive' using errcode = '22023';
      end if;
      if not exists (
        select 1 from public.product_addon_groups pag
        where pag.product_id = v_product.id and pag.addon_group_id = v_addon.addon_group_id
      ) then
        raise exception 'addon_not_linked_to_product' using errcode = '22023';
      end if;

      v_item_subtotal := v_item_subtotal + (v_addon.price * v_quantity);
      v_group_counts := jsonb_set(
        v_group_counts,
        array[v_addon.addon_group_id::text],
        to_jsonb(coalesce((v_group_counts ->> v_addon.addon_group_id::text)::integer, 0) + 1)
      );
    end loop;

    for v_group in
      select g.id, g.name, g.min_selections, g.max_selections, g.is_required
      from public.product_addon_groups pag
      join public.addon_groups g on g.id = pag.addon_group_id
      where pag.product_id = v_product.id and g.is_active = true
    loop
      v_selected_count := coalesce((v_group_counts ->> v_group.id::text)::integer, 0);
      if v_selected_count > v_group.max_selections or v_selected_count < v_group.min_selections then
        raise exception 'addon_group_selection_invalid' using errcode = '22023';
      end if;
    end loop;

    v_subtotal := v_subtotal + v_item_subtotal;
  end loop;

  if p_fulfillment_type = 'delivery' then
    select * into v_zone
      from public._delivery_charge(v_restaurant.id, v_delivery_neighborhood, p_delivery_distance_km, v_subtotal);
    v_delivery_fee := v_zone.delivery_fee;
    v_delivery_distance_km := v_zone.distance_km;
    if v_zone.minimum_order_value is not null and v_subtotal < v_zone.minimum_order_value then
      raise exception 'below_minimum_order' using errcode = '22023';
    end if;
  end if;

  if p_coupon_code is not null and trim(p_coupon_code) <> '' then
    select c.id, c.code, c.discount_type, c.discount_value, c.min_order_value, c.max_uses, c.uses_count,
           c.is_active, c.expires_at
    into v_coupon
    from public.coupons c
    where c.restaurant_id = v_restaurant.id and c.code = upper(trim(p_coupon_code))
    for update;

    if v_coupon.id is null then
      raise exception 'coupon_not_found' using errcode = '22023';
    end if;
    if v_coupon.is_active is not true then
      raise exception 'coupon_inactive' using errcode = '22023';
    end if;
    if v_coupon.expires_at is not null and v_coupon.expires_at < v_now then
      raise exception 'coupon_expired' using errcode = '22023';
    end if;
    if v_coupon.max_uses is not null and v_coupon.uses_count >= v_coupon.max_uses then
      raise exception 'coupon_usage_limit_reached' using errcode = '22023';
    end if;
    if v_coupon.min_order_value is not null and v_subtotal < v_coupon.min_order_value then
      raise exception 'coupon_below_minimum_order' using errcode = '22023';
    end if;

    if v_coupon.discount_type = 'percent' then
      v_discount_amount := round(v_subtotal * v_coupon.discount_value / 100, 2);
    else
      v_discount_amount := v_coupon.discount_value;
    end if;
    if v_discount_amount > v_subtotal then
      v_discount_amount := v_subtotal;
    end if;

    v_coupon_id := v_coupon.id;
    v_coupon_code_used := v_coupon.code;
  end if;

  -- Promocao automatica: vale o MAIOR desconto entre ela e o cupom (nao acumulam). O uso do cupom so e
  -- consumido se ele for o vencedor; empate fica com o cupom. O lock "for update" do cupom segue valendo.
  select * into v_promo from public._promotion_best(v_restaurant.id, v_subtotal, v_now);
  if v_promo.promotion_id is not null and v_promo.discount_amount > v_discount_amount then
    v_discount_amount := v_promo.discount_amount;
    v_promotion_id := v_promo.promotion_id;
    v_promotion_name := v_promo.name;
    v_coupon_id := null;
    v_coupon_code_used := null;
  elsif v_coupon_id is not null then
    update public.coupons set uses_count = uses_count + 1 where id = v_coupon_id;
  end if;

  v_total := v_subtotal - v_discount_amount + v_delivery_fee;

  if v_change_for is not null and v_change_for < v_total then
    raise exception 'invalid_change' using errcode = '22023';
  end if;

  insert into public.order_counters (restaurant_id) values (v_restaurant.id)
    on conflict (restaurant_id) do nothing;

  update public.order_counters
  set last_order_number = last_order_number + 1
  where restaurant_id = v_restaurant.id
  returning last_order_number into v_order_number;

  insert into public.orders as o (
    restaurant_id, public_id, order_number, customer_name, customer_phone, fulfillment_type,
    delivery_zip, delivery_street, delivery_number, delivery_complement, delivery_neighborhood,
    delivery_city, delivery_state, delivery_reference, delivery_distance_km,
    payment_method, change_for, observation, subtotal, delivery_fee, coupon_id, coupon_code,
    discount_amount, total, status, idempotency_key, promotion_id, promotion_name
  )
  values (
    v_restaurant.id, gen_random_uuid(), v_order_number, v_customer_name, v_customer_phone, p_fulfillment_type,
    v_delivery_zip, v_delivery_street, v_delivery_number, v_delivery_complement, v_delivery_neighborhood,
    v_delivery_city, v_delivery_state, v_delivery_reference, v_delivery_distance_km,
    p_payment_method, v_change_for, v_observation, v_subtotal, v_delivery_fee, v_coupon_id, v_coupon_code_used,
    v_discount_amount, v_total, 'received', v_idempotency_key, v_promotion_id, v_promotion_name
  )
  returning o.id, o.public_id into v_order_id, v_order_public_id;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_quantity := (v_item ->> 'quantity')::integer;
    v_item_observation := nullif(trim(coalesce(v_item ->> 'observation', '')), '');

    select p.id, p.name, p.price into v_product
    from public.products p
    where p.id = (v_item ->> 'product_id')::uuid and p.restaurant_id = v_restaurant.id;

    insert into public.order_items (restaurant_id, order_id, product_id, product_name, unit_price, quantity, observation, subtotal)
    values (v_restaurant.id, v_order_id, v_product.id, v_product.name, v_product.price, v_quantity, v_item_observation, v_product.price * v_quantity)
    returning id into v_item_id;

    v_addon_ids := coalesce(v_item -> 'addon_ids', '[]'::jsonb);
    for v_addon_id_text in select jsonb_array_elements_text(v_addon_ids)
    loop
      select a.id, a.name, a.price into v_addon
      from public.addons a
      where a.id = v_addon_id_text::uuid and a.restaurant_id = v_restaurant.id;

      insert into public.order_item_addons (restaurant_id, order_item_id, addon_id, addon_name, unit_price, subtotal)
      values (v_restaurant.id, v_item_id, v_addon.id, v_addon.name, v_addon.price, v_addon.price * v_quantity);
    end loop;
  end loop;

  return query
    select v_order_public_id, v_order_number, 'received'::text, p_fulfillment_type, p_payment_method,
           v_subtotal, v_delivery_fee, v_total, v_now;
exception
  when unique_violation then
    return query
      select o.public_id, o.order_number, o.status, o.fulfillment_type, o.payment_method,
             o.subtotal, o.delivery_fee, o.total, o.created_at
      from public.orders o
      where o.restaurant_id = v_restaurant.id and o.idempotency_key = v_idempotency_key;
end;
$function$;
CREATE OR REPLACE FUNCTION public.get_public_order_repeat(p_slug text, p_public_id uuid)
 RETURNS TABLE(items jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((
    select jsonb_agg(jsonb_build_object(
      'product_id', oi.product_id,
      'product_name', oi.product_name,
      'unit_price', oi.unit_price,
      'quantity', oi.quantity,
      'observation', oi.observation,
      'addons', coalesce((
        select jsonb_agg(jsonb_build_object(
          'addon_id', oia.addon_id, 'addon_name', oia.addon_name, 'unit_price', oia.unit_price
        ) order by oia.created_at)
        from public.order_item_addons oia where oia.order_item_id = oi.id
      ), '[]'::jsonb)
    ) order by oi.created_at)
    from public.order_items oi where oi.order_id = o.id
  ), '[]'::jsonb)
  from public.orders o
  join public.restaurants r on r.id = o.restaurant_id
  where r.slug = p_slug and o.public_id = p_public_id;
$function$;
CREATE OR REPLACE FUNCTION public.quote_checkout(p_slug text, p_fulfillment_type text, p_items jsonb, p_neighborhood text DEFAULT NULL::text, p_distance_km numeric DEFAULT NULL::numeric, p_coupon_code text DEFAULT NULL::text, p_loyalty_token text DEFAULT NULL::text, p_redeem boolean DEFAULT false)
 RETURNS TABLE(subtotal numeric, item_subtotals numeric[], discount_amount numeric, promotion_name text, loyalty_discount numeric, delivery_fee numeric, total numeric, minimum_order_value numeric, fee_to_agree boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
declare
  v_restaurant uuid;
  v_item jsonb;
  v_quantity integer;
  v_product record;
  v_addon record;
  v_addon_id text;
  v_line numeric(10, 2);
  v_lines numeric[] := '{}';
  v_subtotal numeric(10, 2) := 0;
  v_coupon numeric(10, 2) := 0;
  v_discount numeric(10, 2) := 0;
  v_promo record;
  v_promo_name text;
  v_loyalty record;
  v_loyalty_discount numeric(10, 2) := 0;
  v_charge record;
  v_fee numeric(10, 2) := 0;
  v_minimum numeric(10, 2);
  v_to_agree boolean := false;
begin
  select r.id into v_restaurant from public.restaurants r
   where r.slug = lower(trim(p_slug)) and r.onboarding_completed is true and r.status = 'active';
  if v_restaurant is null then
    raise exception 'restaurant_unavailable' using errcode = '22023';
  end if;
  if p_fulfillment_type not in ('delivery', 'pickup', 'dine_in') then
    raise exception 'invalid_fulfillment_type' using errcode = '22023';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 100 then
    raise exception 'empty_cart' using errcode = '22023';
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    begin
      v_quantity := (v_item ->> 'quantity')::integer;
      select p.id, p.price, p.is_available into v_product
        from public.products p
       where p.id = (v_item ->> 'product_id')::uuid and p.restaurant_id = v_restaurant;
    exception when others then
      raise exception 'invalid_items' using errcode = '22023';
    end;
    if v_quantity is null or v_quantity < 1 or v_quantity > 99 then
      raise exception 'invalid_quantity' using errcode = '22023';
    end if;
    if v_product.id is null then
      raise exception 'product_not_found' using errcode = '22023';
    end if;
    if v_product.is_available is not true then
      raise exception 'product_unavailable' using errcode = '22023';
    end if;
    v_line := v_product.price * v_quantity;

    for v_addon_id in select jsonb_array_elements_text(coalesce(v_item -> 'addon_ids', '[]'::jsonb))
    loop
      begin
        select a.id, a.price, a.is_available into v_addon
          from public.addons a
         where a.id = v_addon_id::uuid and a.restaurant_id = v_restaurant;
      exception when others then
        raise exception 'invalid_items' using errcode = '22023';
      end;
      if v_addon.id is null then
        raise exception 'addon_not_found' using errcode = '22023';
      end if;
      if v_addon.is_available is not true then
        raise exception 'addon_unavailable' using errcode = '22023';
      end if;
      v_line := v_line + v_addon.price * v_quantity;
    end loop;

    v_lines := v_lines || v_line;
    v_subtotal := v_subtotal + v_line;
  end loop;

  -- Descontos: as mesmas funções que o resto do checkout já usa; vale o maior entre cupom e promoção.
  if nullif(trim(coalesce(p_coupon_code, '')), '') is not null then
    begin
      select c.discount_amount into v_coupon from public.validate_coupon(p_slug, p_coupon_code, v_subtotal) c;
    exception when sqlstate '22023' then
      v_coupon := 0; -- cupom que não vale mais: sem desconto aqui; o create_order explica o motivo no envio
    end;
  end if;
  v_discount := coalesce(v_coupon, 0);
  select * into v_promo from public._promotion_best(v_restaurant, v_subtotal, now());
  if v_promo.promotion_id is not null and v_promo.discount_amount > v_discount then
    v_discount := v_promo.discount_amount;
    v_promo_name := v_promo.name;
  end if;

  if p_redeem is true and p_loyalty_token is not null then
    select * into v_loyalty from public.get_public_loyalty(p_slug, p_loyalty_token);
    if v_loyalty.available > 0 and v_subtotal >= v_loyalty.min_order_value then
      v_loyalty_discount := greatest(0, least(v_loyalty.reward_value, v_subtotal - v_discount));
    end if;
  end if;

  if p_fulfillment_type = 'delivery' then
    if nullif(trim(coalesce(p_neighborhood, '')), '') is null and exists (
      select 1 from public.delivery_zones dz where dz.restaurant_id = v_restaurant and dz.is_active
    ) then
      v_fee := null;
      select r.minimum_order_value into v_minimum from public.restaurants r where r.id = v_restaurant;
    else
      select * into v_charge from public._delivery_charge(v_restaurant, p_neighborhood, p_distance_km, v_subtotal);
      v_fee := v_charge.delivery_fee;
      v_minimum := v_charge.minimum_order_value;
      v_to_agree := v_charge.to_agree;
    end if;
  end if;

  return query select
    v_subtotal, v_lines, v_discount, v_promo_name, v_loyalty_discount,
    v_fee, v_subtotal - v_discount - v_loyalty_discount + coalesce(v_fee, 0), v_minimum, v_to_agree;
end;
$function$;
