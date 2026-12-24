-- TOTAL-CHECKOUT: o total mostrado ao cliente é o total gravado.
--
-- Uma fonte só para taxa, pedido mínimo, frete grátis e nome do bairro: `_delivery_charge`, usada pelo
-- create_order e pela cotação da tela (`quote_checkout`, só leitura). E o pedido do site só é gravado se o total
-- continuar igual ao que o cliente viu (`create_checkout_order` + gatilho `orders_f_expected_total`).

-- Mesma regra que estava dentro do create_order. Levanta invalid_distance / address_out_of_range como antes.
create function public._delivery_charge(
  p_restaurant_id uuid, p_neighborhood text, p_distance_km numeric, p_subtotal numeric,
  out delivery_fee numeric, out minimum_order_value numeric, out distance_km numeric, out to_agree boolean
)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
#variable_conflict use_column
declare
  v_restaurant record;
  v_zone record;
begin
  select r.delivery_fee, r.minimum_order_value, r.delivery_fee_method, r.delivery_radius_km, r.free_delivery_threshold
    into v_restaurant
    from public.restaurants r
   where r.id = p_restaurant_id;

  select dz.delivery_fee, dz.minimum_order_value
    into v_zone
    from public.delivery_zones dz
   where dz.restaurant_id = p_restaurant_id
     and dz.is_active = true
     and lower(trim(dz.neighborhood)) = lower(nullif(trim(coalesce(p_neighborhood, '')), ''))
   order by dz.created_at, dz.id
   limit 1;

  to_agree := false;
  if v_zone.delivery_fee is not null then
    delivery_fee := v_zone.delivery_fee;
    minimum_order_value := coalesce(v_zone.minimum_order_value, v_restaurant.minimum_order_value);
  else
    if v_restaurant.delivery_radius_km is not null or v_restaurant.delivery_fee_method = 'per_km' then
      if p_distance_km is null or p_distance_km < 0 then
        raise exception 'invalid_distance' using errcode = '22023';
      end if;
      if v_restaurant.delivery_radius_km is not null and p_distance_km > v_restaurant.delivery_radius_km then
        raise exception 'address_out_of_range' using errcode = '22023';
      end if;
      distance_km := p_distance_km;
    end if;

    if v_restaurant.delivery_fee_method = 'per_km' then
      delivery_fee := round(coalesce(v_restaurant.delivery_fee, 0) * p_distance_km, 2);
    else
      delivery_fee := coalesce(v_restaurant.delivery_fee, 0);
      to_agree := v_restaurant.delivery_fee is null;
    end if;
    minimum_order_value := v_restaurant.minimum_order_value;
  end if;

  if v_restaurant.free_delivery_threshold is not null and p_subtotal >= v_restaurant.free_delivery_threshold then
    delivery_fee := 0;
    to_agree := false;
  end if;
end;
$$;

revoke all on function public._delivery_charge(uuid, text, numeric, numeric) from public, anon, authenticated;

-- create_order passa a usar _delivery_charge. Trocas exatas sobre a definição viva: se o trecho esperado não
-- existir uma única vez, nada é alterado.
do $patch$
declare
  v_oid oid;
  v_def text;
  v_pair text[];
  v_n integer;
  v_pairs text[][] := array[
    array[
      $f$
    select dz.delivery_fee, dz.minimum_order_value
    into v_zone
    from public.delivery_zones dz
    where dz.restaurant_id = v_restaurant.id
      and dz.is_active = true
      and lower(trim(dz.neighborhood)) = lower(v_delivery_neighborhood)
    limit 1;

    if v_zone.delivery_fee is not null then
      v_delivery_fee := v_zone.delivery_fee;
      v_effective_minimum_order := coalesce(v_zone.minimum_order_value, v_restaurant.minimum_order_value);
    else
      if v_restaurant.delivery_radius_km is not null or v_restaurant.delivery_fee_method = 'per_km' then
        if p_delivery_distance_km is null or p_delivery_distance_km < 0 then
          raise exception 'invalid_distance' using errcode = '22023';
        end if;
        if v_restaurant.delivery_radius_km is not null and p_delivery_distance_km > v_restaurant.delivery_radius_km then
          raise exception 'address_out_of_range' using errcode = '22023';
        end if;
        v_delivery_distance_km := p_delivery_distance_km;
      end if;

      if v_restaurant.delivery_fee_method = 'per_km' then
        v_delivery_fee := round(coalesce(v_restaurant.delivery_fee, 0) * p_delivery_distance_km, 2);
      else
        v_delivery_fee := coalesce(v_restaurant.delivery_fee, 0);
      end if;
      v_effective_minimum_order := v_restaurant.minimum_order_value;
    end if;
$f$,
      $t$$t$
    ],
    array[
      $f$if p_fulfillment_type = 'delivery' and v_effective_minimum_order is not null
     and v_subtotal < v_effective_minimum_order then
    raise exception 'below_minimum_order' using errcode = '22023';
  end if;$f$,
      $t$if p_fulfillment_type = 'delivery' then
    select * into v_zone
      from public._delivery_charge(v_restaurant.id, v_delivery_neighborhood, p_delivery_distance_km, v_subtotal);
    v_delivery_fee := v_zone.delivery_fee;
    v_delivery_distance_km := v_zone.distance_km;
    if v_zone.minimum_order_value is not null and v_subtotal < v_zone.minimum_order_value then
      raise exception 'below_minimum_order' using errcode = '22023';
    end if;
  end if;$t$
    ],
    array[
      $f$if p_fulfillment_type = 'delivery' and v_restaurant.free_delivery_threshold is not null
     and v_subtotal >= v_restaurant.free_delivery_threshold then
    v_delivery_fee := 0;
  end if;

  v_total$f$,
      $t$v_total$t$
    ]
  ];
begin
  select p.oid into strict v_oid
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'create_order';
  v_def := replace(pg_get_functiondef(v_oid), chr(13), '');

  foreach v_pair slice 1 in array v_pairs loop
    v_n := (length(v_def) - length(replace(v_def, replace(v_pair[1], chr(13), ''), ''))) / length(replace(v_pair[1], chr(13), ''));
    if v_n <> 1 then
      raise exception 'create_order mudou: trecho "%" aparece % vez(es) (esperado 1); nada foi alterado', v_pair[1], v_n
        using errcode = '55000';
    end if;
    v_def := replace(v_def, replace(v_pair[1], chr(13), ''), replace(v_pair[2], chr(13), ''));
  end loop;

  execute v_def;
end
$patch$;

-- O que a tela mostra, calculado no banco e sem gravar nada (função STABLE: o Postgres não deixa ela escrever).
-- delivery_fee nulo = falta o bairro para saber a taxa; o total então vem sem a entrega.
create function public.quote_checkout(
  p_slug text, p_fulfillment_type text, p_items jsonb,
  p_neighborhood text default null, p_distance_km numeric default null,
  p_coupon_code text default null, p_loyalty_token text default null, p_redeem boolean default false
)
returns table (
  subtotal numeric, item_subtotals numeric[], discount_amount numeric, promotion_name text, loyalty_discount numeric,
  delivery_fee numeric, total numeric, minimum_order_value numeric, fee_to_agree boolean
)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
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
$$;

revoke all on function public.quote_checkout(text, text, jsonb, text, numeric, text, text, boolean) from public, anon, authenticated;
grant execute on function public.quote_checkout(text, text, jsonb, text, numeric, text, text, boolean) to service_role;

-- Vitrine: havendo bairro ativo com taxa própria, a taxa padrão não vale para todos (as zonas não são públicas).
create function public.has_neighborhood_delivery_fee(p_slug text)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select exists (
    select 1 from public.delivery_zones dz
      join public.restaurants r on r.id = dz.restaurant_id
     where r.slug = lower(trim(p_slug)) and r.status = 'active' and r.onboarding_completed is true
       and dz.is_active and dz.delivery_fee is not null
  );
$$;

revoke all on function public.has_neighborhood_delivery_fee(text) from public, anon, authenticated;
grant execute on function public.has_neighborhood_delivery_fee(text) to service_role;

-- Depois de todos os descontos (orders_e_loyalty): se o total a gravar não é o que o cliente viu, nada é gravado.
create function public.orders_check_expected_total()
returns trigger
language plpgsql
set search_path to ''
as $$
declare
  v_expected text := nullif(current_setting('menunext.expected_total', true), '');
begin
  if v_expected is not null and new.total is distinct from v_expected::numeric then
    raise exception 'total_changed' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke all on function public.orders_check_expected_total() from public, anon, authenticated;

create trigger orders_f_expected_total
  before insert on public.orders
  for each row execute function public.orders_check_expected_total();

-- Chave de idempotência já usada: o pedido gravado é o mesmo que acabou de ser enviado? Compara o que muda a
-- comida, a entrega, o contato ou o pagamento, com a mesma normalização do create_order (trim; vazio = nulo;
-- troco só em dinheiro). Ordem das linhas e dos adicionais não importa.
create function public._checkout_order_differs(p_order_id uuid, p_order jsonb, p_expected_total numeric)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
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
$$;

revoke all on function public._checkout_order_differs(uuid, jsonb, numeric) from public, anon, authenticated;

-- Pedido do site, da mesa (p_table_code) ou agendado (p_scheduled_for): as mesmas funções de criação, com o
-- total visto pelo cliente. Devolve o que ficou GRAVADO; `differs` = a chave de idempotência já tinha um pedido diferente do que foi enviado agora.
create function public.create_checkout_order(
  p_expected_total numeric, p_order jsonb, p_loyalty_token text default null, p_redeem boolean default false
)
returns table (
  public_id uuid, order_number integer, fulfillment_type text, payment_method text, total numeric, differs boolean
)
language plpgsql
security definer
set search_path to 'public'
as $$
#variable_conflict use_column
declare
  v_public_id uuid;
begin
  if p_order is null or jsonb_typeof(p_order) <> 'object' or p_expected_total is null then
    raise exception 'invalid_items' using errcode = '22023';
  end if;
  perform set_config('menunext.expected_total', p_expected_total::text, true);

  if p_order ? 'p_table_code' then
    select c.public_id into v_public_id from public.create_table_order(
      p_slug => p_order ->> 'p_slug', p_table_code => (p_order ->> 'p_table_code')::uuid,
      p_customer_name => p_order ->> 'p_customer_name', p_items => p_order -> 'p_items',
      p_idempotency_key => p_order ->> 'p_idempotency_key', p_observation => p_order ->> 'p_observation'
    ) c;
  elsif p_order ? 'p_scheduled_for' then
    select c.public_id into v_public_id from public.create_scheduled_order(
      p_slug => p_order ->> 'p_slug', p_scheduled_for => (p_order ->> 'p_scheduled_for')::timestamptz,
      p_customer_name => p_order ->> 'p_customer_name', p_customer_phone => p_order ->> 'p_customer_phone',
      p_payment_method => p_order ->> 'p_payment_method', p_items => p_order -> 'p_items',
      p_idempotency_key => p_order ->> 'p_idempotency_key', p_observation => p_order ->> 'p_observation'
    ) c;
  elsif p_loyalty_token is not null then
    select c.public_id into v_public_id from public.create_loyalty_order(
      p_token => p_loyalty_token, p_redeem => p_redeem,
      p_slug => p_order ->> 'p_slug', p_customer_name => p_order ->> 'p_customer_name',
      p_customer_phone => p_order ->> 'p_customer_phone', p_fulfillment_type => p_order ->> 'p_fulfillment_type',
      p_payment_method => p_order ->> 'p_payment_method', p_items => p_order -> 'p_items',
      p_idempotency_key => p_order ->> 'p_idempotency_key', p_delivery_zip => p_order ->> 'p_delivery_zip',
      p_delivery_street => p_order ->> 'p_delivery_street', p_delivery_number => p_order ->> 'p_delivery_number',
      p_delivery_complement => p_order ->> 'p_delivery_complement',
      p_delivery_neighborhood => p_order ->> 'p_delivery_neighborhood',
      p_delivery_city => p_order ->> 'p_delivery_city', p_delivery_state => p_order ->> 'p_delivery_state',
      p_delivery_reference => p_order ->> 'p_delivery_reference', p_change_for => (p_order ->> 'p_change_for')::numeric,
      p_observation => p_order ->> 'p_observation',
      p_delivery_distance_km => (p_order ->> 'p_delivery_distance_km')::numeric,
      p_coupon_code => p_order ->> 'p_coupon_code'
    ) c;
  else
    select c.public_id into v_public_id from public.create_order(
      p_slug => p_order ->> 'p_slug', p_customer_name => p_order ->> 'p_customer_name',
      p_customer_phone => p_order ->> 'p_customer_phone', p_fulfillment_type => p_order ->> 'p_fulfillment_type',
      p_payment_method => p_order ->> 'p_payment_method', p_items => p_order -> 'p_items',
      p_idempotency_key => p_order ->> 'p_idempotency_key', p_delivery_zip => p_order ->> 'p_delivery_zip',
      p_delivery_street => p_order ->> 'p_delivery_street', p_delivery_number => p_order ->> 'p_delivery_number',
      p_delivery_complement => p_order ->> 'p_delivery_complement',
      p_delivery_neighborhood => p_order ->> 'p_delivery_neighborhood',
      p_delivery_city => p_order ->> 'p_delivery_city', p_delivery_state => p_order ->> 'p_delivery_state',
      p_delivery_reference => p_order ->> 'p_delivery_reference', p_change_for => (p_order ->> 'p_change_for')::numeric,
      p_observation => p_order ->> 'p_observation',
      p_delivery_distance_km => (p_order ->> 'p_delivery_distance_km')::numeric,
      p_coupon_code => p_order ->> 'p_coupon_code'
    ) c;
  end if;

  perform set_config('menunext.expected_total', '', true);

  return query
    select o.public_id, o.order_number, o.fulfillment_type, o.payment_method, o.total,
      public._checkout_order_differs(o.id, p_order, p_expected_total)
    from public.orders o
    where o.public_id = v_public_id;
end;
$$;

revoke all on function public.create_checkout_order(numeric, jsonb, text, boolean) from public, anon, authenticated;
grant execute on function public.create_checkout_order(numeric, jsonb, text, boolean) to service_role;
