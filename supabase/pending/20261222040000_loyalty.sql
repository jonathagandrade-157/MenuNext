-- JON-207: fidelidade "a cada N pedidos, um desconto" (desligada por padrão, por loja).
--
-- Identificação SEM dado pessoal: o aparelho do cliente guarda um código aleatório; o banco guarda só o sha256 dele.
-- Telefone digitado não prova identidade e não consulta nem resgata nada.
-- Selos e resgates são CALCULADOS dos pedidos (nada de saldo gravado): selo = pedido concluído sem benefício;
-- resgate = pedido não cancelado com benefício. Cancelar o pedido que usou o benefício o devolve.
--
-- PENDENTE: não aplicada em produção. Ordem: este arquivo antes do app novo.
-- Rollback:
--   drop trigger orders_e_loyalty on public.orders;
--   alter table public.orders drop column loyalty_card_id, drop column loyalty_discount;
--   drop function public.orders_apply_loyalty(), public._loyalty_counts(uuid),
--     public.get_public_loyalty(text, text), public.get_public_order_loyalty(text, uuid),
--     public.create_loyalty_order(text, boolean, text, text, text, text, text, jsonb, text, text, text, text, text,
--       text, text, text, text, numeric, text, numeric, text),
--     public.set_loyalty_settings(boolean, integer, numeric, numeric);
--   drop table public.loyalty_cards, public.loyalty_settings;
--   (pedidos já criados com benefício mantêm total e desconto corretos.)

create table public.loyalty_settings (
  restaurant_id uuid primary key references public.restaurants (id) on delete cascade,
  enabled boolean not null default false,
  orders_required integer not null default 10 check (orders_required between 2 and 50),
  reward_value numeric(10, 2) not null default 10 check (reward_value > 0 and reward_value <= 1000),
  min_order_value numeric(10, 2) not null default 0 check (min_order_value >= 0),
  updated_at timestamptz not null default now()
);
alter table public.loyalty_settings enable row level security;
revoke all on public.loyalty_settings from public, anon, authenticated;
grant select on public.loyalty_settings to authenticated;
create policy "loyalty_settings_select_members" on public.loyalty_settings
  for select to authenticated using (public.is_restaurant_member(restaurant_id));

-- Sem acesso pela API: só as funções abaixo leem e gravam.
create table public.loyalty_cards (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  token_hash text not null,
  created_at timestamptz not null default now(),
  unique (restaurant_id, token_hash)
);
alter table public.loyalty_cards enable row level security;
revoke all on public.loyalty_cards from public, anon, authenticated;

alter table public.orders
  add column loyalty_card_id uuid references public.loyalty_cards (id) on delete set null,
  add column loyalty_discount numeric(10, 2) not null default 0 check (loyalty_discount >= 0 and loyalty_discount <= discount_amount);
create index orders_loyalty_card_idx on public.orders (loyalty_card_id) where loyalty_card_id is not null;

create or replace function public._loyalty_counts(p_card uuid, out stamps integer, out redeemed integer)
language sql
stable
security definer
set search_path to 'public'
as $$
  select count(*) filter (where o.loyalty_discount = 0 and o.status in ('delivered', 'picked_up'))::integer,
         count(*) filter (where o.loyalty_discount > 0 and o.status <> 'cancelled')::integer
    from public.orders o where o.loyalty_card_id = p_card;
$$;

-- Vincula o pedido ao cartão e, se pedido, aplica o benefício no próprio insert. O cartão fica bloqueado: dois
-- resgates simultâneos entram em fila e o segundo não encontra mais benefício.
create or replace function public.orders_apply_loyalty()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_hash text := nullif(current_setting('menunext.loyalty_hash', true), '');
  v_redeem boolean := coalesce(current_setting('menunext.loyalty_redeem', true), '') = 'true';
  v_cfg public.loyalty_settings;
  v_card uuid;
  v_counts record;
  v_discount numeric(10, 2);
begin
  if new.loyalty_card_id is not null or new.loyalty_discount <> 0 then
    raise exception 'loyalty_only_via_rpc' using errcode = '23514';
  end if;
  if v_hash is null or new.fulfillment_type not in ('delivery', 'pickup') then return new; end if;

  select * into v_cfg from public.loyalty_settings s where s.restaurant_id = new.restaurant_id and s.enabled;
  if v_cfg.restaurant_id is null then
    if v_redeem then raise exception 'loyalty_unavailable' using errcode = '22023'; end if;
    return new;
  end if;

  insert into public.loyalty_cards (restaurant_id, token_hash) values (new.restaurant_id, v_hash)
    on conflict (restaurant_id, token_hash) do nothing;
  select c.id into v_card from public.loyalty_cards c
   where c.restaurant_id = new.restaurant_id and c.token_hash = v_hash for update;
  new.loyalty_card_id := v_card;
  if not v_redeem then return new; end if;

  select * into v_counts from public._loyalty_counts(v_card);
  if v_counts.stamps / v_cfg.orders_required - v_counts.redeemed < 1 then
    raise exception 'loyalty_unavailable' using errcode = '22023';
  end if;
  if new.subtotal < v_cfg.min_order_value then
    raise exception 'loyalty_min_order' using errcode = '22023';
  end if;
  v_discount := least(v_cfg.reward_value, new.subtotal - new.discount_amount);
  if v_discount <= 0 then raise exception 'loyalty_unavailable' using errcode = '22023'; end if;
  new.loyalty_discount := v_discount;
  new.discount_amount := new.discount_amount + v_discount;
  new.total := new.total - v_discount;
  return new;
end;
$$;
create trigger orders_e_loyalty
  before insert on public.orders
  for each row execute function public.orders_apply_loyalty();

-- create_order com o cartão do aparelho. Mesmos parâmetros, mesmas regras.
create or replace function public.create_loyalty_order(
  p_token text, p_redeem boolean,
  p_slug text, p_customer_name text, p_customer_phone text, p_fulfillment_type text, p_payment_method text,
  p_items jsonb, p_idempotency_key text, p_delivery_zip text default null, p_delivery_street text default null,
  p_delivery_number text default null, p_delivery_complement text default null, p_delivery_neighborhood text default null,
  p_delivery_city text default null, p_delivery_state text default null, p_delivery_reference text default null,
  p_change_for numeric default null, p_observation text default null, p_delivery_distance_km numeric default null,
  p_coupon_code text default null
)
returns table (public_id uuid, order_number integer)
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if p_token is null or p_token !~ '^[0-9a-f-]{36}$' then
    raise exception 'invalid_loyalty_token' using errcode = '22023';
  end if;
  perform set_config('menunext.loyalty_hash', encode(sha256(convert_to(p_token, 'UTF8')), 'hex'), true);
  perform set_config('menunext.loyalty_redeem', case when p_redeem then 'true' else '' end, true);
  return query
    select c.public_id, c.order_number
    from public.create_order(
      p_slug, p_customer_name, p_customer_phone, p_fulfillment_type, p_payment_method, p_items, p_idempotency_key,
      p_delivery_zip, p_delivery_street, p_delivery_number, p_delivery_complement, p_delivery_neighborhood,
      p_delivery_city, p_delivery_state, p_delivery_reference, p_change_for, p_observation, p_delivery_distance_km,
      p_coupon_code
    ) c;
  perform set_config('menunext.loyalty_hash', '', true);
  perform set_config('menunext.loyalty_redeem', '', true);
end;
$$;

-- Regra da loja e, com o código do aparelho, o progresso dele. Sem linha = fidelidade desligada.
create or replace function public.get_public_loyalty(p_slug text, p_token text default null)
returns table (orders_required integer, reward_value numeric, min_order_value numeric, stamps integer, available integer)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  v_restaurant uuid;
  v_cfg public.loyalty_settings;
  v_card uuid;
  v_stamps integer := 0;
  v_redeemed integer := 0;
begin
  select r.id into v_restaurant from public.restaurants r
   where r.slug = lower(trim(p_slug)) and r.onboarding_completed and r.status <> 'closed';
  select * into v_cfg from public.loyalty_settings s where s.restaurant_id = v_restaurant and s.enabled;
  if v_cfg.restaurant_id is null then return; end if;

  if p_token is not null then
    select c.id into v_card from public.loyalty_cards c
     where c.restaurant_id = v_restaurant and c.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
    if v_card is not null then
      select k.stamps, k.redeemed into v_stamps, v_redeemed from public._loyalty_counts(v_card) k;
    end if;
  end if;

  orders_required := v_cfg.orders_required;
  reward_value := v_cfg.reward_value;
  min_order_value := v_cfg.min_order_value;
  available := greatest(0, v_stamps / v_cfg.orders_required - v_redeemed);
  stamps := greatest(0, v_stamps - v_redeemed * v_cfg.orders_required);
  return next;
end;
$$;

create or replace function public.get_public_order_loyalty(p_slug text, p_public_id uuid)
returns numeric
language sql
stable
security definer
set search_path to 'public'
as $$
  select o.loyalty_discount from public.orders o
    join public.restaurants r on r.id = o.restaurant_id
   where r.slug = lower(trim(p_slug)) and o.public_id = p_public_id;
$$;

create or replace function public.set_loyalty_settings(
  p_enabled boolean, p_orders_required integer, p_reward_value numeric, p_min_order_value numeric
)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_restaurant uuid;
begin
  select rm.restaurant_id into v_restaurant
    from public.restaurant_members rm
   where rm.user_id = auth.uid() and rm.role = 'OWNER'
   order by rm.restaurant_id limit 1;
  if v_restaurant is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  insert into public.loyalty_settings (restaurant_id, enabled, orders_required, reward_value, min_order_value, updated_at)
  values (v_restaurant, coalesce(p_enabled, false), p_orders_required, p_reward_value, coalesce(p_min_order_value, 0), now())
  on conflict (restaurant_id) do update set
    enabled = excluded.enabled, orders_required = excluded.orders_required, reward_value = excluded.reward_value,
    min_order_value = excluded.min_order_value, updated_at = now();
end;
$$;

revoke all on function public._loyalty_counts(uuid) from public, anon, authenticated;
revoke all on function public.orders_apply_loyalty() from public, anon, authenticated;
revoke all on function public.create_loyalty_order(text, boolean, text, text, text, text, text, jsonb, text, text, text, text, text, text, text, text, text, numeric, text, numeric, text) from public, anon, authenticated;
grant execute on function public.create_loyalty_order(text, boolean, text, text, text, text, text, jsonb, text, text, text, text, text, text, text, text, text, numeric, text, numeric, text) to service_role;
revoke all on function public.get_public_loyalty(text, text) from public, anon, authenticated;
grant execute on function public.get_public_loyalty(text, text) to service_role;
revoke all on function public.get_public_order_loyalty(text, uuid) from public, anon, authenticated;
grant execute on function public.get_public_order_loyalty(text, uuid) to service_role;
revoke all on function public.set_loyalty_settings(boolean, integer, numeric, numeric) from public, anon, authenticated;
grant execute on function public.set_loyalty_settings(boolean, integer, numeric, numeric) to authenticated;
