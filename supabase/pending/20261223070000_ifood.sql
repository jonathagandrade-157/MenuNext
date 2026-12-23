-- MenuNext — JON-218: recepção de pedidos do iFood.
--
-- PENDENTE: não aplicar em produção sem autorização. Aplicar ANTES de publicar o código que lê orders.channel.
--
-- ROLLBACK: desligar IFOOD_INTEGRATION; drop function public.apply_ifood_event; drop table public.ifood_events,
-- public.ifood_orders, public.ifood_merchants; restaurar guard_online_order_flood de 20261212010000.
-- As colunas orders.channel/channel_reference e o meio de pagamento 'ifood' só podem voltar atrás sem pedidos do
-- iFood no banco; havendo pedidos, mantenha as colunas (não apague histórico de venda).

alter table public.orders add column channel text check (channel in ('ifood'));
alter table public.orders add column channel_reference text check (channel_reference is null or length(channel_reference) <= 20);

-- "ifood" = pago dentro do aplicativo do iFood. Só existe em pedido do canal (atenção: comparação com NULL passaria
-- num CHECK, por isso "is not null").
alter table public.orders drop constraint orders_payment_method_check;
alter table public.orders add constraint orders_payment_method_check
  check (payment_method in ('pix', 'cash', 'card', 'tab', 'ifood'));
alter table public.orders add constraint orders_ifood_payment_only_channel
  check (payment_method <> 'ifood' or channel is not null);

-- O iFood não entrega o telefone real do cliente.
alter table public.orders drop constraint orders_customer_phone_check;
alter table public.orders add constraint orders_customer_phone_check check (
  fulfillment_type in ('counter', 'dine_in')
  or channel is not null
  or length(regexp_replace(customer_phone, '\D', '', 'g')) between 10 and 11
);

-- Pedido do canal não conta no limite contra robôs do checkout (ele chega autenticado e não pode bloquear a loja).
create or replace function public.guard_online_order_flood()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_since timestamptz := now() - interval '10 minutes';
  v_total integer;
  v_phone integer;
  v_digits text;
begin
  if new.fulfillment_type = 'counter' or new.channel is not null then
    return new;
  end if;

  select count(*) into v_total
  from public.orders o
  where o.restaurant_id = new.restaurant_id and o.fulfillment_type <> 'counter' and o.channel is null
    and o.created_at >= v_since;
  if v_total >= 300 then
    raise exception 'order_rate_limited' using errcode = '54000';
  end if;

  v_digits := regexp_replace(coalesce(new.customer_phone, ''), '\D', '', 'g');
  if length(v_digits) >= 10 then
    select count(*) into v_phone
    from public.orders o
    where o.restaurant_id = new.restaurant_id and o.fulfillment_type <> 'counter' and o.channel is null
      and o.created_at >= v_since
      and regexp_replace(coalesce(o.customer_phone, ''), '\D', '', 'g') = v_digits;
    if v_phone >= 15 then
      raise exception 'order_rate_limited' using errcode = '54000';
    end if;
  end if;

  return new;
end;
$$;

-- Vínculo loja <-> merchant do iFood. Só o administrador da plataforma grava (service_role/SQL), depois de conferir a
-- posse: se o lojista pudesse digitar o código, receberia pedidos (e dados de clientes) de outra loja.
create table public.ifood_merchants (
  restaurant_id uuid primary key references public.restaurants (id) on delete cascade,
  merchant_id text not null unique check (length(merchant_id) between 1 and 64),
  created_at timestamptz not null default now()
);

create table public.ifood_orders (
  external_id text primary key check (length(external_id) between 1 and 64),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  order_id uuid not null unique references public.orders (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.ifood_events (
  event_id text primary key check (length(event_id) between 1 and 64),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  external_id text not null,
  code text not null,
  occurred_at timestamptz,
  result text not null,
  received_at timestamptz not null default now()
);

alter table public.ifood_merchants enable row level security;
alter table public.ifood_orders enable row level security;
alter table public.ifood_events enable row level security;
revoke all on public.ifood_merchants, public.ifood_orders, public.ifood_events from anon, authenticated;

-- Aplica um evento. Devolve: created | updated | ignored | duplicate | unknown_merchant | needs_order | invalid.
-- Repetido não faz nada; fora de ordem nunca faz o pedido andar para trás; cancelamento vale enquanto não concluído.
create or replace function public.apply_ifood_event(
  p_event_id text,
  p_merchant_id text,
  p_external_id text,
  p_code text,
  p_occurred_at timestamptz,
  p_order jsonb
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_restaurant uuid;
  v_link public.ifood_orders;
  v_order public.orders;
  v_type text;
  v_target text;
  v_total numeric(10, 2);
  v_discount numeric(10, 2);
  v_fee numeric(10, 2);
  v_change numeric(10, 2);
  v_number integer;
  v_item jsonb;
  v_option jsonb;
  v_item_id uuid;
  v_product uuid;
  v_result text;
  c_rank constant text[] := array['received', 'confirmed', 'preparing', 'ready', 'out_for_delivery'];
begin
  if coalesce(length(p_event_id), 0) not between 1 and 64 or coalesce(length(p_external_id), 0) not between 1 and 64
     or coalesce(length(p_code), 0) not between 1 and 20 then
    return 'invalid';
  end if;

  select m.restaurant_id into v_restaurant from public.ifood_merchants m where m.merchant_id = p_merchant_id;
  if v_restaurant is null then return 'unknown_merchant'; end if;

  -- Serializa os eventos do mesmo pedido (dois "novo pedido" simultâneos criam um só).
  perform pg_advisory_xact_lock(hashtextextended('ifood:' || p_external_id, 0));

  if exists (select 1 from public.ifood_events e where e.event_id = p_event_id) then return 'duplicate'; end if;

  select * into v_link from public.ifood_orders l where l.external_id = p_external_id;
  if v_link.external_id is not null and v_link.restaurant_id <> v_restaurant then return 'unknown_merchant'; end if;

  v_target := case p_code
    when 'PLC' then 'received'
    when 'CFM' then 'confirmed'
    when 'RTP' then 'ready'
    when 'DSP' then 'out_for_delivery'
    when 'CON' then 'delivered'
    when 'CAN' then 'cancelled'
  end;

  if v_target is null then
    insert into public.ifood_events (event_id, restaurant_id, external_id, code, occurred_at, result)
    values (p_event_id, v_restaurant, p_external_id, p_code, p_occurred_at, 'ignored');
    return 'ignored';
  end if;

  if v_link.external_id is null then
    if p_order is null then return 'needs_order'; end if;
    v_type := p_order ->> 'type';
    v_total := (p_order ->> 'total')::numeric;
    v_discount := coalesce((p_order ->> 'discount')::numeric, 0);
    v_fee := case when v_type = 'delivery' then coalesce((p_order ->> 'deliveryFee')::numeric, 0) else 0 end;
    v_change := (p_order ->> 'changeFor')::numeric;
    if v_type is null or v_type not in ('delivery', 'pickup') or v_total is null or v_total < 0 or v_discount < 0
       or v_fee < 0 or v_total + v_discount - v_fee < 0
       or coalesce(jsonb_array_length(p_order -> 'items'), 0) not between 1 and 200 then
      return 'invalid';
    end if;
  else
    select * into v_order from public.orders o where o.id = v_link.order_id for update;
    v_type := v_order.fulfillment_type;
  end if;

  -- Retirada não tem "saiu para entrega"; a conclusão dela é "retirado".
  if v_type = 'pickup' then
    v_target := case v_target when 'out_for_delivery' then 'ready' when 'delivered' then 'picked_up' else v_target end;
  end if;

  if v_link.external_id is null then
    insert into public.order_counters (restaurant_id, last_order_number) values (v_restaurant, 1)
    on conflict (restaurant_id) do update set last_order_number = order_counters.last_order_number + 1
    returning last_order_number into v_number;

    insert into public.orders (
      restaurant_id, order_number, channel, channel_reference, customer_name, customer_phone, fulfillment_type,
      delivery_zip, delivery_street, delivery_number, delivery_complement, delivery_neighborhood, delivery_city,
      delivery_state, delivery_reference, payment_method, change_for, observation, subtotal, discount_amount,
      delivery_fee, total, status, idempotency_key,
      confirmed_at, ready_at, out_for_delivery_at, delivered_at, picked_up_at
    ) values (
      v_restaurant, v_number, 'ifood', left(p_order ->> 'displayId', 20),
      coalesce(nullif(left(btrim(coalesce(p_order ->> 'customerName', '')), 120), ''), 'Cliente iFood'),
      left(coalesce(p_order ->> 'phone', ''), 40), v_type,
      case when v_type = 'delivery' then left(p_order #>> '{address,zip}', 20) end,
      case when v_type = 'delivery' then coalesce(nullif(btrim(p_order #>> '{address,street}'), ''), 'ver no iFood') end,
      case when v_type = 'delivery' then coalesce(nullif(btrim(p_order #>> '{address,number}'), ''), 's/n') end,
      case when v_type = 'delivery' then left(p_order #>> '{address,complement}', 120) end,
      case when v_type = 'delivery' then coalesce(nullif(btrim(p_order #>> '{address,neighborhood}'), ''), 'ver no iFood') end,
      case when v_type = 'delivery' then coalesce(nullif(btrim(p_order #>> '{address,city}'), ''), 'ver no iFood') end,
      case when v_type = 'delivery' then left(p_order #>> '{address,state}', 2) end,
      case when v_type = 'delivery' then left(p_order #>> '{address,reference}', 200) end,
      coalesce(p_order ->> 'paymentMethod', 'ifood'),
      case when p_order ->> 'paymentMethod' = 'cash' and v_change >= v_total then v_change end,
      left(p_order ->> 'observation', 300),
      v_total + v_discount - v_fee, v_discount, v_fee, v_total, v_target, 'ifood:' || p_external_id,
      case when v_target = 'confirmed' then now() end,
      case when v_target = 'ready' then now() end,
      case when v_target = 'out_for_delivery' then now() end,
      case when v_target = 'delivered' then now() end,
      case when v_target = 'picked_up' then now() end
    ) returning * into v_order;

    insert into public.ifood_orders (external_id, restaurant_id, order_id)
    values (p_external_id, v_restaurant, v_order.id);

    for v_item in select * from jsonb_array_elements(p_order -> 'items') loop
      -- Cadastrando o id do produto do MenuNext como "código PDV" no iFood, o item cai na estação certa da cozinha.
      select p.id into v_product from public.products p
       where p.restaurant_id = v_restaurant and p.id::text = v_item ->> 'externalCode';
      insert into public.order_items (restaurant_id, order_id, product_id, product_name, unit_price, quantity, observation, subtotal)
      values (v_restaurant, v_order.id, v_product,
              coalesce(nullif(left(btrim(coalesce(v_item ->> 'name', '')), 200), ''), 'Item iFood'),
              greatest(coalesce((v_item ->> 'unitPrice')::numeric, 0), 0),
              (v_item ->> 'quantity')::integer,
              left(v_item ->> 'observation', 200),
              greatest(coalesce((v_item ->> 'total')::numeric, 0), 0))
      returning id into v_item_id;
      for v_option in select * from jsonb_array_elements(coalesce(v_item -> 'options', '[]'::jsonb)) loop
        insert into public.order_item_addons (restaurant_id, order_item_id, addon_name, unit_price, subtotal)
        values (v_restaurant, v_item_id,
                coalesce(nullif(left(btrim(coalesce(v_option ->> 'name', '')), 120), ''), 'Opção'),
                greatest(coalesce((v_option ->> 'unitPrice')::numeric, 0), 0),
                greatest(coalesce((v_option ->> 'total')::numeric, 0), 0));
      end loop;
    end loop;
    v_result := 'created';
  elsif v_order.status in ('cancelled', 'delivered', 'picked_up') then
    v_result := 'ignored';
  elsif v_target in ('cancelled', 'delivered', 'picked_up')
     or array_position(c_rank, v_target) > array_position(c_rank, v_order.status) then
    insert into public.order_status_history (restaurant_id, order_id, from_status, to_status, changed_by, reason)
    values (v_restaurant, v_order.id, v_order.status, v_target, null,
            case when v_target = 'cancelled' then 'Cancelado no iFood' end);
    update public.orders set
      status = v_target,
      confirmed_at = case when v_target = 'confirmed' then now() else confirmed_at end,
      ready_at = case when v_target = 'ready' then now() else ready_at end,
      out_for_delivery_at = case when v_target = 'out_for_delivery' then now() else out_for_delivery_at end,
      delivered_at = case when v_target = 'delivered' then now() else delivered_at end,
      picked_up_at = case when v_target = 'picked_up' then now() else picked_up_at end
    where id = v_order.id;
    v_result := 'updated';
  else
    v_result := 'ignored';
  end if;

  insert into public.ifood_events (event_id, restaurant_id, external_id, code, occurred_at, result)
  values (p_event_id, v_restaurant, p_external_id, p_code, p_occurred_at, v_result);
  return v_result;
end;
$$;

revoke all on function public.apply_ifood_event(text, text, text, text, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.apply_ifood_event(text, text, text, text, timestamptz, jsonb) to service_role;
