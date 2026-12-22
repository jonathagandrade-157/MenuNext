-- JON-206: retirada agendada (desligada por padrão), com vagas por janela.
--
-- PENDENTE: não aplicada em produção. Depende de 20261222000000 (prazo de pico) e 20261222020000 (mesas).
-- Ordem: este arquivo antes do app novo. Desligada, nada muda para a loja.
--
-- Rollback (cancele ou conclua antes os pedidos agendados):
--   reaplicar orders_set_promised_time (20261222020000) e a definição de create_order guardada com
--   pg_get_functiondef antes de aplicar; drop trigger orders_d_schedule on public.orders;
--   alter table public.orders drop column scheduled_for, drop column scheduled_until, drop column kitchen_at;
--   drop function public.orders_assign_schedule(), public._scheduling_slots(uuid, timestamptz),
--     public.get_public_schedule_slots(text), public.get_public_order_schedule(text, uuid),
--     public.create_scheduled_order(text, timestamptz, text, text, text, jsonb, text, text),
--     public.set_scheduling_settings(boolean, integer, integer, integer, integer, integer, date[]);
--   drop table public.scheduling_settings;

create table public.scheduling_settings (
  restaurant_id uuid primary key references public.restaurants (id) on delete cascade,
  enabled boolean not null default false,
  slot_minutes integer not null default 30 check (slot_minutes in (15, 30, 60)),
  capacity integer not null default 4 check (capacity between 1 and 100),
  min_notice_minutes integer not null default 60 check (min_notice_minutes between 30 and 1440),
  max_days_ahead integer not null default 2 check (max_days_ahead between 1 and 14),
  kitchen_lead_minutes integer not null default 30 check (kitchen_lead_minutes between 0 and 240),
  -- Dias (do turno) sem agendamento, como feriados. Só afeta a retirada agendada.
  closed_dates date[] not null default '{}' check (cardinality(closed_dates) <= 60),
  updated_at timestamptz not null default now()
);
alter table public.scheduling_settings enable row level security;
revoke all on public.scheduling_settings from public, anon, authenticated;
grant select on public.scheduling_settings to authenticated;
create policy "scheduling_settings_select_members" on public.scheduling_settings
  for select to authenticated using (public.is_restaurant_member(restaurant_id));

alter table public.orders
  add column scheduled_for timestamptz,
  add column scheduled_until timestamptz,
  add column kitchen_at timestamptz,
  add constraint orders_schedule_only_pickup check (scheduled_for is null or fulfillment_type = 'pickup');
create index orders_schedule_idx on public.orders (restaurant_id, scheduled_for) where scheduled_for is not null;

-- create_order: a única mudança é aceitar retirada AGENDADA com a loja fechada (o horário conferido é o da janela).
do $patch$
declare
  v_oid oid;
  v_def text;
  v_from text := $f$if not v_is_open and p_fulfillment_type <> 'counter' then$f$;
  v_to text := $t$if not v_is_open and p_fulfillment_type <> 'counter'
     and not (p_fulfillment_type = 'pickup' and coalesce(current_setting('menunext.scheduled_for', true), '') <> '') then$t$;
  v_n integer;
begin
  select p.oid into strict v_oid
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'create_order';
  v_def := replace(pg_get_functiondef(v_oid), chr(13), '');
  v_n := (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from);
  if v_n <> 1 then
    raise exception 'create_order mudou: bloco de loja fechada aparece % vez(es) (esperado 1); nada foi alterado', v_n
      using errcode = '55000';
  end if;
  execute replace(v_def, v_from, replace(v_to, chr(13), ''));
end
$patch$;

-- Janelas que cabem inteiras nos turnos cadastrados, de agora + antecedência até o último dia permitido.
create or replace function public._scheduling_slots(p_restaurant_id uuid, p_now timestamptz)
returns table (slot_start timestamptz, slot_end timestamptz, remaining integer)
language sql
stable
security definer
set search_path to 'public'
as $$
  with cfg as (
    select * from public.scheduling_settings s where s.restaurant_id = p_restaurant_id and s.enabled
  ),
  days as (
    -- começa em "ontem": o fim de um turno que atravessa a meia-noite ainda pode ter janela
    select ((p_now at time zone 'America/Sao_Paulo')::date + g) as day, c.closed_dates
      from cfg c, generate_series(-1, c.max_days_ahead) g
  ),
  periods as (
    select (d.day + bh.opens_at) at time zone 'America/Sao_Paulo' as opens,
           (d.day + bh.closes_at + case when bh.closes_at <= bh.opens_at then interval '1 day' else interval '0' end)
             at time zone 'America/Sao_Paulo' as closes
      from days d
      join public.business_hours bh
        on bh.restaurant_id = p_restaurant_id
       and bh.day_of_week = extract(dow from d.day)::smallint
       and bh.opens_at < time '24:00'
     where not (d.day = any (d.closed_dates))
  ),
  slots as (
    select distinct g.s as starts, g.s + make_interval(mins => c.slot_minutes) as ends
      from periods p
     cross join cfg c
     cross join lateral generate_series(p.opens, p.closes - make_interval(mins => c.slot_minutes),
                                        make_interval(mins => c.slot_minutes)) as g(s)
     where g.s >= p_now + make_interval(mins => c.min_notice_minutes)
  )
  select s.starts, s.ends,
         greatest(0, c.capacity - (
           select count(*)::integer from public.orders o
            where o.restaurant_id = p_restaurant_id and o.status <> 'cancelled'
              and o.scheduled_for < s.ends and o.scheduled_until > s.starts))
    from slots s cross join cfg c
   order by s.starts;
$$;

-- A vaga é conferida e ocupada no próprio insert, com a configuração da loja bloqueada: pedidos simultâneos para a
-- mesma janela entram em fila e o que passar da capacidade é recusado. Cancelar libera (só contam os não cancelados).
create or replace function public.orders_assign_schedule()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_slot timestamptz := nullif(current_setting('menunext.scheduled_for', true), '')::timestamptz;
  v_cfg public.scheduling_settings;
  v_count integer;
begin
  if v_slot is null then
    if new.scheduled_for is not null or new.scheduled_until is not null or new.kitchen_at is not null then
      raise exception 'schedule_only_via_rpc' using errcode = '23514';
    end if;
    return new;
  end if;
  if new.fulfillment_type <> 'pickup' then
    raise exception 'schedule_unavailable' using errcode = '22023';
  end if;

  select * into v_cfg from public.scheduling_settings s
   where s.restaurant_id = new.restaurant_id and s.enabled
   for update;
  if v_cfg.restaurant_id is null then
    raise exception 'schedule_unavailable' using errcode = '22023';
  end if;

  new.scheduled_for := v_slot;
  new.scheduled_until := v_slot + make_interval(mins => v_cfg.slot_minutes);
  new.kitchen_at := v_slot - make_interval(mins => v_cfg.kitchen_lead_minutes);

  select count(*) into v_count from public.orders o
   where o.restaurant_id = new.restaurant_id and o.status <> 'cancelled'
     and o.scheduled_for < new.scheduled_until and o.scheduled_until > new.scheduled_for;
  if v_count >= v_cfg.capacity then
    raise exception 'slot_full' using errcode = '54000';
  end if;
  return new;
end;
$$;
create trigger orders_d_schedule
  before insert on public.orders
  for each row execute function public.orders_assign_schedule();

-- Pedido agendado tem hora marcada: não recebe prazo em minutos.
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
  if new.fulfillment_type in ('counter', 'dine_in') or new.scheduled_for is not null then return new; end if;

  select r.estimated_delivery_min_minutes, r.estimated_delivery_max_minutes into v_min, v_max
  from public.restaurants r where r.id = new.restaurant_id;
  select d.extra_minutes into v_extra
  from public.restaurant_delays d where d.restaurant_id = new.restaurant_id and d.expires_at > now();

  new.promised_min_minutes := v_min + coalesce(v_extra, 0);
  new.promised_max_minutes := v_max + coalesce(v_extra, 0);
  return new;
end;
$$;

-- O que o cliente pode escolher agora (só janelas com vaga, loja ativa e com retirada).
create or replace function public.get_public_schedule_slots(p_slug text)
returns table (slot_start timestamptz, slot_end timestamptz)
language sql
stable
security definer
set search_path to 'public'
as $$
  select s.slot_start, s.slot_end
    from public.restaurants r
   cross join lateral public._scheduling_slots(r.id, now()) s
   where r.slug = lower(trim(p_slug)) and r.onboarding_completed and r.status = 'active' and r.service_pickup
     and public._restaurant_access_state(r.id) is null
     and s.remaining > 0
   order by s.slot_start
   limit 400;
$$;

create or replace function public.create_scheduled_order(
  p_slug text,
  p_scheduled_for timestamptz,
  p_customer_name text,
  p_customer_phone text,
  p_payment_method text,
  p_items jsonb,
  p_idempotency_key text,
  p_observation text default null
)
returns table (public_id uuid, order_number integer)
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_restaurant uuid;
begin
  select r.id into v_restaurant from public.restaurants r where r.slug = lower(trim(p_slug));
  if v_restaurant is null then
    raise exception 'restaurant_not_found' using errcode = '22023';
  end if;

  -- Repetição da mesma tentativa (rede caiu depois de gravar): devolve o pedido já criado, sem conferir a janela.
  return query
    select o.public_id, o.order_number from public.orders o
     where o.restaurant_id = v_restaurant and o.idempotency_key = trim(coalesce(p_idempotency_key, ''));
  if found then return; end if;

  if not exists (select 1 from public._scheduling_slots(v_restaurant, now()) s where s.slot_start = p_scheduled_for) then
    raise exception 'invalid_schedule' using errcode = '22023';
  end if;

  perform set_config('menunext.scheduled_for', p_scheduled_for::text, true);
  return query
    select c.public_id, c.order_number
    from public.create_order(
      p_slug, p_customer_name, p_customer_phone, 'pickup', p_payment_method, p_items, p_idempotency_key,
      null, null, null, null, null, null, null, null, null, p_observation, null, null
    ) c;
  perform set_config('menunext.scheduled_for', '', true);
end;
$$;

create or replace function public.get_public_order_schedule(p_slug text, p_public_id uuid)
returns table (scheduled_for timestamptz, scheduled_until timestamptz)
language sql
stable
security definer
set search_path to 'public'
as $$
  select o.scheduled_for, o.scheduled_until
    from public.orders o
    join public.restaurants r on r.id = o.restaurant_id
   where r.slug = lower(trim(p_slug)) and o.public_id = p_public_id and o.scheduled_for is not null;
$$;

create or replace function public.set_scheduling_settings(
  p_enabled boolean,
  p_slot_minutes integer,
  p_capacity integer,
  p_min_notice integer,
  p_max_days integer,
  p_kitchen_lead integer,
  p_closed_dates date[]
)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_restaurant uuid;
  v_pickup boolean;
begin
  select rm.restaurant_id into v_restaurant
    from public.restaurant_members rm
   where rm.user_id = auth.uid() and rm.role = 'OWNER'
   order by rm.restaurant_id limit 1;
  if v_restaurant is null then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  select r.service_pickup into v_pickup from public.restaurants r where r.id = v_restaurant;
  if p_enabled and v_pickup is not true then
    raise exception 'pickup_required' using errcode = '22023';
  end if;

  insert into public.scheduling_settings as s
    (restaurant_id, enabled, slot_minutes, capacity, min_notice_minutes, max_days_ahead, kitchen_lead_minutes, closed_dates, updated_at)
  values
    (v_restaurant, coalesce(p_enabled, false), p_slot_minutes, p_capacity, p_min_notice, p_max_days, p_kitchen_lead,
     coalesce(p_closed_dates, '{}'), now())
  on conflict (restaurant_id) do update set
    enabled = excluded.enabled, slot_minutes = excluded.slot_minutes, capacity = excluded.capacity,
    min_notice_minutes = excluded.min_notice_minutes, max_days_ahead = excluded.max_days_ahead,
    kitchen_lead_minutes = excluded.kitchen_lead_minutes, closed_dates = excluded.closed_dates, updated_at = now();
end;
$$;

revoke all on function public._scheduling_slots(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.orders_assign_schedule() from public, anon, authenticated;
revoke all on function public.get_public_schedule_slots(text) from public, anon, authenticated;
grant execute on function public.get_public_schedule_slots(text) to service_role;
revoke all on function public.create_scheduled_order(text, timestamptz, text, text, text, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.create_scheduled_order(text, timestamptz, text, text, text, jsonb, text, text) to service_role;
revoke all on function public.get_public_order_schedule(text, uuid) from public, anon, authenticated;
grant execute on function public.get_public_order_schedule(text, uuid) to service_role;
revoke all on function public.set_scheduling_settings(boolean, integer, integer, integer, integer, integer, date[]) from public, anon, authenticated;
grant execute on function public.set_scheduling_settings(boolean, integer, integer, integer, integer, integer, date[]) to authenticated;
