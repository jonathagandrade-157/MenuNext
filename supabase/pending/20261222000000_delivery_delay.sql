-- JON-201: acréscimo temporário no prazo (horário de pico) e prazo prometido guardado no pedido.
--
-- Rollback:
--   drop trigger orders_set_promised_time on public.orders;
--   drop function public.orders_set_promised_time(), public.set_delivery_delay(uuid, integer, integer),
--     public.get_public_delivery_delay(text), public.get_public_order_promise(text, uuid);
--   drop table public.restaurant_delays;
--   alter table public.orders drop column promised_min_minutes, drop column promised_max_minutes;

create table public.restaurant_delays (
  restaurant_id uuid primary key references public.restaurants (id) on delete cascade,
  extra_minutes integer not null check (extra_minutes between 1 and 120),
  expires_at timestamptz not null,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

alter table public.restaurant_delays enable row level security;
revoke all on public.restaurant_delays from public, anon, authenticated;
grant select on public.restaurant_delays to authenticated;
create policy "restaurant_delays_select_members" on public.restaurant_delays
  for select to authenticated using (public.is_restaurant_member(restaurant_id));

alter table public.orders
  add column promised_min_minutes integer,
  add column promised_max_minutes integer;

-- Escrita só por aqui. Membro da loja (OWNER ou STAFF); p_extra = 0 volta ao normal.
create or replace function public.set_delivery_delay(p_restaurant_id uuid, p_extra integer, p_duration integer)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expires timestamptz;
begin
  if auth.uid() is null or not public.is_restaurant_member(p_restaurant_id) then
    raise exception 'not_authorized';
  end if;
  if p_extra = 0 then
    delete from public.restaurant_delays where restaurant_id = p_restaurant_id;
    return null;
  end if;
  if p_extra is null or p_extra not between 1 and 120 then raise exception 'invalid_extra_minutes'; end if;
  if p_duration is null or p_duration not between 15 and 240 then raise exception 'invalid_duration'; end if;

  v_expires := now() + make_interval(mins => p_duration);
  insert into public.restaurant_delays (restaurant_id, extra_minutes, expires_at, updated_by, updated_at)
  values (p_restaurant_id, p_extra, v_expires, auth.uid(), now())
  on conflict (restaurant_id) do update
    set extra_minutes = excluded.extra_minutes, expires_at = excluded.expires_at,
        updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  return v_expires;
end;
$$;

-- O que o cliente precisa saber antes de confirmar: só o acréscimo ainda válido de uma loja publicada.
create or replace function public.get_public_delivery_delay(p_slug text)
returns table (extra_minutes integer, expires_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select d.extra_minutes, d.expires_at
  from public.restaurants r
  join public.restaurant_delays d on d.restaurant_id = r.id
  where r.slug = p_slug and d.expires_at > now() and public.is_restaurant_publicly_visible(r.id);
$$;

-- Acompanhamento: mesma chave do get_public_order (slug + public_id).
create or replace function public.get_public_order_promise(p_slug text, p_public_id uuid)
returns table (promised_min_minutes integer, promised_max_minutes integer, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select o.promised_min_minutes, o.promised_max_minutes, o.created_at
  from public.orders o
  join public.restaurants r on r.id = o.restaurant_id
  where r.slug = p_slug and o.public_id = p_public_id;
$$;

-- Vale para qualquer caminho que crie pedido online. Balcão não tem prazo prometido.
create or replace function public.orders_set_promised_time()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_min integer;
  v_max integer;
  v_extra integer;
begin
  new.promised_min_minutes := null;
  new.promised_max_minutes := null;
  if new.fulfillment_type = 'counter' then return new; end if;

  select r.estimated_delivery_min_minutes, r.estimated_delivery_max_minutes into v_min, v_max
  from public.restaurants r where r.id = new.restaurant_id;
  select d.extra_minutes into v_extra
  from public.restaurant_delays d where d.restaurant_id = new.restaurant_id and d.expires_at > now();

  new.promised_min_minutes := v_min + coalesce(v_extra, 0);
  new.promised_max_minutes := v_max + coalesce(v_extra, 0);
  return new;
end;
$$;

create trigger orders_set_promised_time
  before insert on public.orders
  for each row execute function public.orders_set_promised_time();

revoke all on function public.set_delivery_delay(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.set_delivery_delay(uuid, integer, integer) to authenticated;
-- Leituras públicas: só pelo servidor (service_role), como as demais RPCs do checkout.
revoke all on function public.get_public_delivery_delay(text) from public, anon, authenticated;
grant execute on function public.get_public_delivery_delay(text) to service_role;
revoke all on function public.get_public_order_promise(text, uuid) from public, anon, authenticated;
grant execute on function public.get_public_order_promise(text, uuid) to service_role;
revoke all on function public.orders_set_promised_time() from public, anon, authenticated;
